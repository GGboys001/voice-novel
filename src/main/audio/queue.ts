import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { AnnotationMode, Book, Chapter, Job, Scope, Segment, Settings } from '../../shared/types'
import { annotationTargets } from '../../shared/annotation'
import { resolveVoice, scopeLines, summarize } from '../../shared/audio'
import { analyze, AnalyzeReviewError, applyLabels, batches } from '../novel/analyze'
import { validDirection } from '../../shared/direction'
import { direct, directionBatches } from '../novel/direction'
import { isChatConfigurationError, speak } from '../providers'
import { fingerprint, normalize } from './synthesize'
import { exportAudio } from './export'
import type { Library } from '../db'

export type Output = { file: string; lines: Segment[]; gap: number }
export const active = (job: Job | null) => job?.state === 'running' || job?.state === 'paused'
export const message = (err: unknown) => err instanceof Error ? err.message : '操作失败，请稍后重试。'

function invalidateLine(book: Book, settings: Settings, cache: string, line: Segment) {
  if (line.direction && !validDirection(book, settings, line)) {
    delete line.direction; delete line.audio; delete line.duration; delete line.error
  }
  if (!line.audio) return
  const v = resolveVoice(book, settings, line)
  if (!v || (v.provider.tagLibrary?.trim() && !line.direction) || fingerprint(v.provider, v.voice, line.text, line.direction) !== line.audio || !existsSync(join(cache, line.audio + '.wav'))) {
    delete line.audio; delete line.duration; delete line.error
  }
}

export function invalidate(book: Book, settings: Settings, cache: string, chapters = book.chapters) {
  for (const ch of chapters) for (const line of ch.segments) invalidateLine(book, settings, cache, line)
}

export class Queue {
  private controller = new AbortController()
  private release?: () => void
  private current?: Promise<void>
  constructor(private db: Library, private ffmpeg: string, private emit: (job: Job) => void, public job: Job | null) {}
  get busy() { return !!this.current }
  async wait() { await this.current }
  private commit(book: Book, job: Job, chapters: Chapter[] = []) {
    this.db.save(book, job, chapters)
    this.emit({...job})
  }
  async control(book: Book, type: 'pause' | 'resume' | 'cancel' | 'dismiss') {
    const job = this.job
    if (type === 'dismiss' && !this.busy) { this.job = null; this.db.save(book, null, []); return }
    if (!job || !this.busy) return
    if (type === 'pause') job.state = 'paused'
    else if (type === 'resume') { job.state = 'running'; this.release?.() }
    else if (type === 'cancel') { this.controller.abort(); this.release?.(); await this.wait(); return }
    this.commit(book, job)
  }
  start(book: Book, settings: Settings, kind: Job['kind'], scope: Scope, outputs: Output[] = [], mode?: AnnotationMode) {
    if (this.busy) throw new Error('请先完成当前任务。')
    const provider = settings.providers.find(p => p.kind === 'llm' && p.id === settings.llmId)
    // 保留旧命令语义：analyze 原本也会在已有音色的台词上自动补标签。
    const annotation = kind === 'analyze' ? 'both' : kind === 'direct' ? 'tags' : kind === 'annotate' ? mode : undefined
    const selected = kind === 'export' ? [] : scopeLines(book, scope)
    const force = !!scope.segmentId && (kind === 'annotate' || kind === 'direct')
    const plan = annotation && annotationTargets(book, settings, scope, annotation, force)
    const speakers = new Set(plan ? plan.speakers : [])
    const needsTags = (line: Segment) => resolveVoice(book, settings, line)?.provider.tagLibrary?.trim() &&
      (force || !validDirection(book, settings, line))
    const todo = new Set(plan ? [...plan.speakers, ...plan.tags] : kind === 'synthesize'
      ? selected.filter(l => !l.audio || scope.segmentId || needsTags(l)) : [])
    const parts = book.chapters.map(ch => ({ch, lines: ch.segments.filter(l => todo.has(l))})).filter(item => item.lines.length)
    if (annotation && !provider) throw new Error('请先在模型设置中配置并选择 LLM。')
    if (kind === 'synthesize') {
      const info = summarize(book, settings, scope)
      if (info.pending || info.unbound) throw new Error('请先确认所有说话人，并为每个角色绑定音色。')
    }
    const total = kind === 'export' ? outputs.length : todo.size
    if (!total) throw new Error(annotation === 'speakers' || kind === 'analyze'
      ? '没有需要分析的片段，手动校对过的内容会被保留。' : '没有需要处理的片段。')
    const job: Job = {kind, scope, state: 'running', total, done:0, failed:0, message:''}
    this.controller = new AbortController()
    const signal = this.controller.signal
    this.job = job
    this.commit(book, job)

    const gate = async () => {
      while (job.state === 'paused' && !signal.aborted) await new Promise<void>(resolve => { this.release = resolve })
      this.release = undefined
      signal.throwIfAborted()
    }
    const phase = (text: string) => {
      if (job.message === text) return
      job.message = text
      this.commit(book, job)
    }
    const review = (what: string) => async (count: number) => {
      await gate()
      phase(`正在复核 ${count} 句的${what}…`)
    }
    let key: string | undefined
    let blocked: Error | undefined
    let lastError = ''
    const llmKey = () => {
      if (blocked) throw blocked
      try {
        if (!provider) throw new Error('语音标签需要先配置并选择 LLM。')
        return key ??= this.db.secret(provider.id)
      } catch (e) {
        throw (blocked = new Error(message(e)))
      }
    }
    const settled = new Set<Segment>()
    const failed = new Set<Segment>()
    const finish = (line: Segment) => {
      if (settled.has(line)) return
      settled.add(line)
      job.done++
    }
    const fail = (line: Segment, error: unknown) => {
      failed.add(line)
      line.error = lastError = message(error)
      job.failed++
      finish(line)
    }
    const failLlm = (line: Segment, error: unknown) => {
      if (isChatConfigurationError(error)) blocked = error
      fail(line, error)
    }
    const reviewSpeaker = review('说话人')
    const reviewTags = review('语音标签')
    const run = async () => {
      if (kind === 'export') {
        for (const out of outputs) {
          await gate()
          await exportAudio(this.ffmpeg, out.lines.map(l => join(this.db.cache, l.audio + '.wav')), out.file, out.gap, signal)
          job.done++; this.commit(book,job)
        }
        return
      }
      if (speakers.size && provider) {
        for (const {ch,lines} of parts) for (const chunk of batches(lines.filter(l => speakers.has(l)))) {
          await gate()
          phase('正在识别说话人…')
          const index = ch.segments.indexOf(chunk[0])
          let cause: unknown
          let labels: Awaited<ReturnType<typeof analyze>>
          try {
            labels = await analyze(provider, llmKey(), book.roles, chunk, ch.segments.slice(Math.max(0,index-4),index), signal,
              { chapterLines: ch.segments, onReview: reviewSpeaker })
          } catch (e) {
            signal.throwIfAborted()
            cause = e instanceof AnalyzeReviewError ? e.cause : e
            labels = e instanceof AnalyzeReviewError ? e.labels : []
          }
          signal.throwIfAborted()
          const previousRoles = chunk.map(line => line.roleId)
          // 线索不足不覆盖已有归属，模型错误也不能部分改写台词。
          applyLabels(book.roles, chunk, labels.filter(label => label.speaker && !label.error))
          const byId = new Map(labels.map(label => [label.id, label]))
          for (const [i,line] of chunk.entries()) {
            const label = byId.get(line.id)
            if (!label || label.error) {
              failLlm(line, label?.error ? new Error(label.error) : cause ?? new Error('复核后仍缺少说话人结果。'))
              continue
            }
            if (line.roleId !== previousRoles[i]) invalidateLine(book,settings,this.db.cache,line)
            delete line.error
            if (!line.roleId) job.pending = (job.pending ?? 0) + 1
            if (annotation !== 'both' || !needsTags(line)) finish(line)
          }
          this.commit(book,job,[ch])
        }
      }
      if (annotation !== 'speakers') {
        if (annotation) job.skippedTags = selected.filter(line => line.roleId && !failed.has(line) &&
          !resolveVoice(book,settings,line)?.provider.tagLibrary?.trim()).length
        for (const {ch,lines} of parts) {
          const ready = lines.filter(l => !settled.has(l))
          for (const { tts, chunk } of directionBatches(book, settings, ready, force)) {
            await gate()
            phase('正在标注语音标签…')
            try {
              const secret = llmKey()
              const read = await direct(provider!, secret, book, ch, tts, chunk, signal, reviewTags)
              signal.throwIfAborted()
              for (const line of chunk) {
                try {
                  const direction = read(line)
                  if (JSON.stringify(line.direction) !== JSON.stringify(direction)) {
                    delete line.audio; delete line.duration
                  }
                  line.direction = direction
                  delete line.error
                  if (kind !== 'synthesize') finish(line)
                } catch (e) { failLlm(line, e) }
              }
            } catch (e) {
              signal.throwIfAborted()
              for (const line of chunk) failLlm(line, e)
            }
            this.commit(book,job,[ch])
          }
          for (const line of ready) {
            if (settled.has(line)) continue
            if (kind !== 'synthesize') { finish(line); continue }
            await gate()
            phase('正在合成音频…')
            try {
              const v = resolveVoice(book, settings, line)!
              if (v.provider.tagLibrary?.trim() && !validDirection(book, settings, line)) {
                throw new Error('语音标记无效，请重新标记。')
              }
              const hash = fingerprint(v.provider,v.voice,line.text,line.direction)
              const file = join(this.db.cache,hash + '.wav')
              const speech = await speak(v.provider,this.db.secret(v.provider.id),v.voice,line.text,signal,line.direction)
              const duration = await normalize(this.ffmpeg,speech.audio,file,signal,speech.raw)
              Object.assign(line, {audio:hash, duration, error:undefined})
              finish(line)
            } catch (e) {
              signal.throwIfAborted()
              fail(line, e)
            }
            this.commit(book,job,[ch])
          }
        }
      }
    }
    this.current = run().then(() => {
      job.state = 'finished'
      const completed = kind === 'export' ? '音频已导出' : kind === 'synthesize' ? '配音已完成'
        : annotation === 'tags' ? '语音标签已标注' : annotation === 'speakers' ? '说话人已识别' : '切分与标注已完成'
      const notes = []
      if (job.pending) notes.push(`${job.pending} 句复核后仍缺少说话人线索，可在「待确认」中校对`)
      if (job.skippedTags) notes.push(`${job.skippedTags} 句未绑定带标签库的音色，已跳过语音标签`)
      if (lastError) notes.push(lastError)
      job.message = [job.failed ? '部分片段处理失败' : completed, ...notes].join(' · ')
    }).catch(e => {
      job.state = signal.aborted ? 'interrupted' : 'finished'
      if (!signal.aborted) { job.failed += job.total - job.done; job.done = job.total }
      job.message = signal.aborted ? '任务已停止，完成的片段已保留。' : message(e)
    }).finally(() => {
      this.current = undefined
      this.commit(book, job)
    })
  }
}
