import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Book, Chapter, Job, Scope, Segment, Settings } from '../../shared/types'
import { resolveVoice, scopeLines, summarize } from '../../shared/audio'
import { analyze, applyLabels, batches } from '../novel/analyze'
import { validDirection } from '../../shared/direction'
import { direct, directionBatches } from '../novel/direction'
import { speak } from '../providers'
import { fingerprint, normalize } from './synthesize'
import { exportAudio } from './export'
import type { Library } from '../db'

export type Output = { file: string; lines: Segment[]; gap: number }
export const active = (job: Job | null) => job?.state === 'running' || job?.state === 'paused'
export const message = (err: unknown) => err instanceof Error ? err.message : '操作失败，请稍后重试。'

export function invalidate(book: Book, settings: Settings, cache: string, chapters = book.chapters) {
  for (const ch of chapters) for (const line of ch.segments) {
    if (line.direction && !validDirection(book, settings, line)) {
      delete line.direction; delete line.audio; delete line.duration; delete line.error
    }
    if (!line.audio) continue
    const v = resolveVoice(book, settings, line)
    if (!v || (v.provider.tagLibrary?.trim() && !line.direction) || fingerprint(v.provider, v.voice, line.text, line.direction) !== line.audio || !existsSync(join(cache, line.audio + '.wav'))) {
      delete line.audio; delete line.duration; delete line.error
    }
  }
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
  start(book: Book, settings: Settings, kind: Job['kind'], scope: Scope, outputs: Output[] = []) {
    if (this.busy) throw new Error('请先完成当前任务。')
    const provider = settings.providers.find(p => p.kind === 'llm' && p.id === settings.llmId)
    const selected = scopeLines(book, scope)
    const force = kind === 'direct' && !!scope.segmentId
    const todo = new Set(selected.filter(line => {
      if (kind === 'analyze' && !line.locked) return true
      if (kind === 'export') return false
      if (kind === 'synthesize' && (!line.audio || scope.segmentId)) return true
      const tts = resolveVoice(book, settings, line)?.provider
      return tts?.tagLibrary?.trim() && (force || !validDirection(book, settings, line))
    }))
    const parts = book.chapters.map(ch => ({ch, lines: ch.segments.filter(l => todo.has(l))})).filter(item => item.lines.length)
    if (kind === 'analyze' && !provider) throw new Error('请先在模型设置中配置并选择 LLM。')
    if (kind === 'synthesize') {
      const info = summarize(book, settings, scope)
      if (info.pending || info.unbound) throw new Error('请先确认所有说话人，并为每个角色绑定音色。')
    }
    const total = kind === 'export' ? outputs.length : todo.size
    if (!total) throw new Error(kind === 'analyze' ? '没有需要分析的片段，手动校对过的内容会被保留。' : '没有需要处理的片段。')
    const job: Job = {kind, scope, state: 'running', total, done:0, failed:0, message:''}
    this.controller = new AbortController()
    const signal = this.controller.signal
    this.job = job
    this.commit(book, job)
    const gate = async () => {
      if (job.state === 'paused') await new Promise<void>(resolve => { this.release = resolve })
      this.release = undefined
      signal.throwIfAborted()
    }
    const run = async () => {
      if (kind === 'export') {
        for (const out of outputs) {
          await gate()
          await exportAudio(this.ffmpeg, out.lines.map(l => join(this.db.cache, l.audio + '.wav')), out.file, out.gap, signal)
          job.done++; this.commit(book,job)
        }
        return
      }
      for (const {ch,lines} of parts) {
        const failed = new Set<Segment>()
        const fail = (line: Segment, e: unknown) => {
          failed.add(line)
          line.error = job.message = message(e)
          job.failed++; job.done++
        }
        if (kind === 'analyze' && provider) {
          for (const chunk of batches(lines.filter(l => !l.locked))) {
            await gate()
            try {
              const index = ch.segments.indexOf(chunk[0])
              const labels = await analyze(provider, this.db.secret(provider.id), book.roles, chunk,
                ch.segments.slice(Math.max(0,index-4),index), signal)
              signal.throwIfAborted()
              applyLabels(book.roles,chunk,labels)
              invalidate(book, settings, this.db.cache, [ch])
              for (const line of chunk) {
                delete line.error
                if (!line.roleId) fail(line, new Error('模型未能确定说话人，请手动选择或重试。'))
              }
            } catch (e) {
              signal.throwIfAborted()
              for (const line of chunk) fail(line, e)
            }
            this.commit(book,job,[ch])
          }
        }
        const ready = lines.filter(l => !failed.has(l))
        for (const { tts, chunk } of directionBatches(book, settings, ready, force)) {
          await gate()
          try {
            if (!provider) throw new Error('语音标记需要先配置并选择 LLM。')
            const read = await direct(provider, this.db.secret(provider.id), book, ch, tts, chunk, signal)
            for (const line of chunk) {
              try {
                const direction = read(line)
                if (JSON.stringify(line.direction) !== JSON.stringify(direction)) {
                  delete line.audio; delete line.duration
                }
                line.direction = direction
                delete line.error
              } catch (e) { fail(line, e) }
            }
          } catch (e) {
            signal.throwIfAborted()
            for (const line of chunk) fail(line, e)
          }
          this.commit(book,job,[ch])
        }
        for (const line of ready) {
          if (failed.has(line)) continue
          if (kind !== 'synthesize') { job.done++; continue }
          await gate()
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
            job.done++
          } catch (e) {
            signal.throwIfAborted()
            fail(line, e)
          }
          this.commit(book,job,[ch])
        }
        if (kind !== 'synthesize') this.commit(book,job,[ch])
      }
    }
    this.current = run().then(() => {
      job.state = 'finished'
      if (!job.failed) job.message = kind === 'export' ? '音频已导出' : kind === 'synthesize' ? '配音已完成' : kind === 'direct' ? '语音标记已完成' : '角色分析已完成'
      else if (!job.message) job.message = '部分片段需要确认。'
    }).catch(e => {
      job.state = signal.aborted ? 'interrupted' : 'finished'
      if (!signal.aborted) job.failed += job.total - job.done
      job.message = signal.aborted ? '任务已停止，完成的片段已保留。' : message(e)
    }).finally(() => {
      this.current = undefined
      this.commit(book, job)
    })
  }
}
