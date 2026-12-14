import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { Library, type Cipher } from '../src/main/db'
import { direct } from '../src/main/novel/direction'
import { isChatConfigurationError, speak } from '../src/main/providers'
import { Studio } from '../src/main/studio'
import { validDirection } from '../src/shared/direction'
import { newProvider } from '../src/shared/providers'
import type { Book, Chapter, Provider, Segment, Voice } from '../src/shared/types'

const ffmpeg = process.env.FFMPEG_PATH || resolve('node_modules/@ffmpeg-installer/win32-x64/ffmpeg.exe')

function makeWav(hz: number, duration = 0.1): Buffer {
  const dir = mkdtempSync(join(tmpdir(), 'vn-tag-wav-'))
  try {
    const file = join(dir, 'tone.wav')
    execFileSync(
      ffmpeg,
      ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', `sine=frequency=${hz}:sample_rate=24000:duration=${duration}`,
        '-ac', '1', '-f', 'wav', file],
      { windowsHide: true }
    )
    return readFileSync(file)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const testCipher: Cipher = {
  encryptString: plain => Buffer.from(`enc:${plain}`, 'utf8'),
  decryptString: blob => {
    const raw = blob.toString('utf8')
    if (!raw.startsWith('enc:')) throw new Error('bad cipher')
    return raw.slice(4)
  }
}

const libA = '## 拟声标签\n```\n(laugh) 笑着说\n[轻快] 语气轻快\n```\n\n## 停顿\n```\n<#x#> 停顿秒数\n```\n\n## 参数说明\nhappy 高兴'
const libB = '(低声) 压低声音\n[叹气] 轻叹'

type PromptLine = { id: string; text: string; speaker: string | null; before?: unknown[]; after?: unknown[]; reason?: string }
type DirectionPrompt = { library: string; tagMode: string; allowedTokens: string[]; allowedFieldNames?: string[]; allowPause: boolean; lines: PromptLine[] }
type TtsB = { voice: string; text: string; tone: string; emotion: string; paralanguage: string }
let mockUrl = ''
let server: ReturnType<typeof createServer>
let roleCalls = 0
let directionCalls = 0
const directionPrompts: Array<DirectionPrompt & { system: string }> = []
let directionOverride: ((line: PromptLine, tags: string[]) => unknown) | undefined
let directionResponse: ((prompt: DirectionPrompt) => string | number | null) | undefined
let ttsA: Array<{ voice: string; input: string }> = []
let ttsB: TtsB[] = []
let toneA: Buffer = Buffer.alloc(0)
let toneB: Buffer = Buffer.alloc(0)

function reply(res: ServerResponse, content: string) {
  res.writeHead(200, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify({ choices: [{ message: { content } }] }))
}

beforeAll(async () => {
  toneA = makeWav(300)
  toneB = makeWav(500)
  server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(Buffer.from(c))
    const body = Buffer.concat(chunks).toString('utf8')

    if (req.url === '/v1/chat/completions') {
      const { messages } = JSON.parse(body)
      const prompt = JSON.parse(messages[1].content) as { lines: PromptLine[] } | DirectionPrompt
      if ('library' in prompt) {
        directionCalls++
        directionPrompts.push({ ...prompt, system: messages[0].content })
        if (directionResponse) {
          const response = directionResponse(prompt)
          if (typeof response === 'string') reply(res, response)
          else if (response === null) res.destroy()
          else res.writeHead(response).end()
          return
        }
        const tokens = prompt.allowedTokens ?? []
        const tags = tokens.map(token => token.slice(1, -1))
        const items = prompt.lines.map(line => {
          if (directionOverride) return directionOverride(line, tags)
          if (line.text.includes('明天见')) {
            return { id: line.id, marked: `${tokens[0]}${line.text.replace('。', '<#0.50#>。')}`, tone: tags[1] ?? '', emotion: 'happy', paralanguage: 'clear-throat' }
          }
          if (line.text.includes('别忘了带伞')) {
            return { id: line.id, marked: `${tokens[0]}${line.text}`, tone: '', emotion: '', paralanguage: tags[0] }
          }
          return { id: line.id, marked: line.text, tone: '', emotion: '', paralanguage: '' }
        })
        reply(res, JSON.stringify(items))
        return
      }
      roleCalls++
      reply(res, JSON.stringify(prompt.lines.map(l => {
        if (l.text.includes('明天见')) return { id: l.id, speaker: '林澈' }
        if (l.text.includes('别忘了带伞')) return { id: l.id, speaker: '沈遥' }
        if (l.text.includes('谁在门口')) return { id: l.id, speaker: null }
        return { id: l.id, speaker: '旁白' }
      })))
      return
    }

    if (req.url === '/v1/audio/speech') {
      const payload = JSON.parse(body) as { voice: string; input: string }
      ttsA.push({ voice: payload.voice, input: payload.input })
      res.writeHead(200, { 'Content-Type': 'audio/wav' })
      res.end(toneA)
      return
    }

    if (req.url === '/tts-b') {
      const payload = JSON.parse(body) as TtsB
      ttsB.push(payload)
      res.writeHead(200, { 'Content-Type': 'audio/wav' })
      res.end(toneB)
      return
    }

    res.writeHead(404)
    res.end('not found')
  })
  await new Promise<void>(done => {
    server.listen(0, '127.0.0.1', () => {
      mockUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
      done()
    })
  })
})

afterEach(() => { directionResponse = undefined })

afterAll(async () => {
  await new Promise<void>(done => server.close(() => done()))
})

describe('按 TTS 绑定的语音标签库标注并合成', () => {
  it('分模型打标 → 行内/字段两种传递 → 换库、改文本、强制重标与失败保护 → 重启复用', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vn-tag-studio-'))
    let db: Library | null = null
    let studio: Studio
    // 每次操作后片段对象可能被替换，断言一律重新取当前数据。
    const all = (): Segment[] => studio.book.chapters.flatMap(c => c.segments)
    const find = (keyword: string): Segment => all().find(l => l.text.includes(keyword))!
    const role = (name: string) => studio.book.roles.find(r => r.name === name)!

    try {
      db = new Library(dir, testCipher)
      studio = new Studio(db, ffmpeg, () => {})

      const llm: Provider = { ...newProvider('llm'), id: 'mock-llm', name: '模拟 LLM', url: `${mockUrl}/v1`, model: 'mock-gpt' }
      const providerA: Provider = {
        ...newProvider('tts'), id: 'mock-tts-a', name: '模拟 TTS A', url: `${mockUrl}/v1`, model: 'mock-a', tagLibrary: libA
      }
      const providerB: Provider = {
        ...newProvider('tts'), id: 'mock-tts-b', name: '模拟 TTS B', mode: 'custom', url: `${mockUrl}/tts-b`, model: 'mock-b',
        body: JSON.stringify({ text: '$raw', voice: '$voice', speed: '$speed', tone: '$tone', emotion: '$emotion', paralanguage: '$paralanguage' }),
        tagLibrary: libB, tagMode: 'fields'
      }
      const plain: Provider = { ...newProvider('tts'), id: 'mock-tts-plain', name: '无标签库 TTS', url: `${mockUrl}/v1`, model: 'mock-plain' }

      // 非法标签库不能保存
      await expect(studio.dispatch({ type: 'provider', provider: { ...providerA, tagLibrary: '[重复] 甲\n[重复] 乙' }, key: 'k' }))
        .rejects.toThrow('标签重复')
      await expect(studio.dispatch({ type: 'provider', provider: { ...providerA, tagLibrary: '只有说明文字，没有任何标签' }, key: 'k' }))
        .rejects.toThrow('至少需要一行')

      await studio.dispatch({ type: 'provider', provider: llm, key: 'mock-llm-key' })
      await studio.dispatch({ type: 'provider', provider: providerA, key: 'mock-a-key' })
      await studio.dispatch({ type: 'provider', provider: providerB, key: 'mock-b-key' })
      await studio.dispatch({ type: 'provider', provider: plain, key: 'mock-plain-key' })
      const voices: Voice[] = [
        { id: 'voice-a', name: 'A 音色', providerId: providerA.id, voiceId: 'v-a', speed: 1 },
        { id: 'voice-b', name: 'B 音色', providerId: providerB.id, voiceId: 'v-b', speed: 1 },
        { id: 'voice-plain', name: '无库音色', providerId: plain.id, voiceId: 'v-plain', speed: 1 }
      ]
      for (const voice of voices) await studio.dispatch({ type: 'voice', voice })

      const story = [
        '第一章 雨夜车站',
        '雨点敲打着玻璃窗。',
        '“明天见。”',
        '“别忘了带伞。”',
        '第二章 晨光微露',
        '天边泛起鱼肚白。',
        '“谁在门口？”'
      ].join('\n')
      await studio.dispatch({ type: 'create', title: '标签短篇', text: story })
      expect(studio.book.chapters).toHaveLength(2)

      // 角色标注按章分批，不明说话人再复核一次；还没有绑定音色，不请求语音标签。
      await studio.dispatch({ type: 'analyze', scope: {} })
      await studio.queue.wait()
      expect(roleCalls).toBe(3)
      expect(directionCalls).toBe(0)

      const shen = role('沈遥')
      const pending = all().find(l => !l.roleId)!
      expect(pending.text).toContain('谁在门口')
      await studio.dispatch({ type: 'line', id: pending.id, roleId: shen.id, text: pending.text })
      expect(all().find(l => l.id === pending.id)?.locked).toBe(true)

      await studio.dispatch({ type: 'role', role: { ...studio.book.roles.find(r => r.id === 'narrator')!, voiceId: 'voice-a' } })
      await studio.dispatch({ type: 'role', role: { ...role('林澈'), voiceId: 'voice-a' } })
      await studio.dispatch({ type: 'role', role: { ...shen, voiceId: 'voice-b' } })

      // AI 批量批注按音色所属 TTS 分组，每章每组调用 LLM 一次。
      await studio.dispatch({ type: 'direct', scope: {} })
      await studio.queue.wait()
      expect(studio.queue.job?.state).toBe('finished')
      expect(studio.queue.job?.failed).toBe(0)
      expect(directionCalls).toBe(4)
      expect(all().every(l => !!l.direction && !l.audio)).toBe(true)
      await studio.dispatch({ type: 'synthesize', scope: {} })
      await studio.queue.wait()
      expect(studio.queue.job?.failed).toBe(0)
      expect(directionCalls).toBe(4)
      expect(all().every(l => !!l.audio && !!l.direction)).toBe(true)
      // 每个角色只把自己的台词发给音色所属配置的标签库，且仍附带上下文。
      const promptsA = directionPrompts.filter(p => p.library === libA)
      const promptsB = directionPrompts.filter(p => p.library === libB)
      expect(promptsA).toHaveLength(2)
      expect(promptsB).toHaveLength(2)
      expect(promptsA.flatMap(p => p.lines.map(l => l.speaker))).toEqual(['旁白', '林澈', '旁白'])
      expect(promptsB.flatMap(p => p.lines.map(l => l.speaker))).toEqual(['沈遥', '沈遥'])
      expect(Array.isArray(promptsB[0].lines[0].before)).toBe(true)
      expect(Array.isArray(promptsB[0].lines[0].after)).toBe(true)
      expect(promptsA[0]).toMatchObject({ tagMode: 'inline', allowedTokens: ['(laugh)', '[轻快]'], allowPause: true })
      expect(promptsA[0].allowedFieldNames).toBeUndefined()
      expect(promptsA[0].system).toContain('tone、emotion、paralanguage 一律填空字符串')
      expect(promptsA[0].system).toContain('0.01–99.99')
      expect(promptsB[0]).toMatchObject({ tagMode: 'fields', allowedTokens: ['(低声)', '[叹气]'], allowedFieldNames: ['低声', '叹气'], allowPause: false })
      expect(promptsB[0].system).toContain('字段模式')
      expect(promptsB[0].system).toContain('不得在 marked 插入')

      // A 的行内停顿原样传入朗读文本，不保存未授权的裸参数；B 的独立字段仍按旧合同传递。
      const markedA = '(laugh)“明天见<#0.50#>。”'
      expect(find('明天见').direction).toMatchObject({ marked: markedA, tone: '轻快', emotion: '', paralanguage: '' })
      expect(find('别忘了带伞').direction).toMatchObject({ marked: '(低声)“别忘了带伞。”', tone: '', emotion: '', paralanguage: '低声' })
      expect(ttsA).toHaveLength(3)
      expect(ttsA.find(c => c.input.includes('明天见'))?.input).toBe(markedA)
      expect(ttsA.filter(c => !c.input.includes('明天见')).every(c => !c.input.includes('['))).toBe(true)
      expect(ttsB).toHaveLength(2)
      expect(ttsB.find(c => c.text.includes('别忘了带伞'))).toMatchObject({ text: '“别忘了带伞。”', tone: '', emotion: '', paralanguage: '低声' })
      expect(ttsB.every(c => !c.text.includes('[') && !c.text.includes('(低声)'))).toBe(true)

      // 未改动时完全复用缓存，不再请求 LLM 或 TTS
      ttsA = []; ttsB = []
      let calls = directionCalls
      await expect(studio.dispatch({ type: 'synthesize', scope: {} })).rejects.toThrow('没有需要处理的片段')
      expect(ttsA).toHaveLength(0)
      expect(ttsB).toHaveLength(0)
      expect(directionCalls).toBe(calls)

      // 更换 A 的标签库：仅 A 的台词标注和音频失效，B 保持不变
      const savedA = studio.settings.providers.find(p => p.id === providerA.id)!
      await studio.dispatch({ type: 'provider', provider: { ...savedA, tagLibrary: `${libA}\n[惊讶] 吃惊` } })
      expect(all().filter(l => l.roleId !== shen.id).every(l => !l.direction && !l.audio)).toBe(true)
      expect(all().filter(l => l.roleId === shen.id).every(l => !!l.direction && !!l.audio)).toBe(true)
      await studio.dispatch({ type: 'synthesize', scope: {} })
      await studio.queue.wait()
      expect(ttsA).toHaveLength(3)
      expect(ttsB).toHaveLength(0)
      expect(directionCalls).toBe(calls + 2)

      // 单句强制重标：模型改动原文时标错、保留旧稿，且绝不把不合格文本发给 TTS
      ttsA = []; ttsB = []
      const oldDirection = find('明天见').direction
      calls = directionCalls
      directionOverride = line => ({ id: line.id, marked: `${line.text}！`, tone: '', emotion: '', paralanguage: '' })
      await studio.dispatch({ type: 'direct', scope: { segmentId: find('明天见').id } })
      await studio.queue.wait()
      expect(studio.queue.job?.failed).toBe(1)
      expect(find('明天见').error).toContain('改动了原文')
      expect(directionCalls).toBe(calls + 2)
      expect(find('明天见').direction).toEqual(oldDirection)
      expect(ttsA).toHaveLength(0)

      // 即使标签在另一个 TTS 的库里合法，也不能在当前音色下使用。
      calls = directionCalls
      directionOverride = line => ({ id: line.id, marked: `(低声)${line.text}`, tone: '', emotion: '', paralanguage: '' })
      await studio.dispatch({ type: 'direct', scope: { segmentId: find('明天见').id } })
      await studio.queue.wait()
      expect(studio.queue.job?.failed).toBe(1)
      expect(find('明天见').direction).toEqual(oldDirection)
      expect(ttsA).toHaveLength(0)

      expect(find('明天见').error).toContain('未声明标签「(低声)」')
      expect(directionCalls).toBe(calls + 2)

      // 重新标注成功且结果变化：旧音频作废，重配时使用新的朗读稿
      directionOverride = (line, tags) => ({ id: line.id, marked: `[${tags[1]}]${line.text}`, tone: '', emotion: '', paralanguage: '' })
      await studio.dispatch({ type: 'direct', scope: { segmentId: find('明天见').id } })
      await studio.queue.wait()
      expect(studio.queue.job?.failed).toBe(0)
      expect(find('明天见').direction?.marked).toBe('[轻快]“明天见。”')
      expect(find('明天见').error).toBeUndefined()
      expect(find('明天见').audio).toBeUndefined()
      directionOverride = undefined
      await studio.dispatch({ type: 'synthesize', scope: { segmentId: find('明天见').id } })
      await studio.queue.wait()
      expect(ttsA).toEqual([{ voice: 'v-a', input: '[轻快]“明天见。”' }])

      // 修改台词文本：标注和音频一并失效
      await studio.dispatch({ type: 'line', id: find('别忘了带伞').id, roleId: shen.id, text: '“别忘了带伞，路上滑。”' })
      expect(find('路上滑').direction).toBeUndefined()
      expect(find('路上滑').audio).toBeUndefined()

      // 改用没有标签库的 TTS：旧标注作废，配音直接发送原文
      await studio.dispatch({ type: 'role', role: { ...role('林澈'), voiceId: 'voice-plain' } })
      expect(find('明天见').direction).toBeUndefined()
      await expect(studio.dispatch({ type: 'direct', scope: { segmentId: find('明天见').id } })).rejects.toThrow('没有需要处理的片段')
      ttsA = []; ttsB = []
      await studio.dispatch({ type: 'synthesize', scope: {} })
      await studio.queue.wait()
      expect(ttsA.find(c => c.voice === 'v-plain')?.input).toBe('“明天见。”')
      expect(ttsB).toHaveLength(1)
      expect(ttsB[0].text).toBe('“别忘了带伞，路上滑。”')

      // 重启后标注仍然有效：单句重配不再请求 LLM
      calls = directionCalls
      db.close()
      db = new Library(dir, testCipher)
      studio = new Studio(db, ffmpeg, () => {})
      expect(all().filter(l => l.roleId === shen.id).every(l => validDirection(studio.book, studio.settings, l))).toBe(true)
      ttsA = []; ttsB = []
      await studio.dispatch({ type: 'synthesize', scope: { segmentId: find('谁在门口').id } })
      await studio.queue.wait()
      expect(directionCalls).toBe(calls)
      expect(ttsA).toHaveLength(0)
      expect(ttsB).toHaveLength(1)
      expect(ttsB[0].text).toBe('“谁在门口？”')

      db.close()
      db = null
    } finally {
      try { db?.close() } catch { /* ignore */ }
      await rm(dir, { recursive: true, force: true })
    }
  }, 30000)

  it('自定义占位符仅收到原文、合法标记和已授权字段；无效结果不发往语音服务', async () => {
    ttsB = []
    const llm: Provider = { ...newProvider('llm'), url: `${mockUrl}/v1`, model: 'mock-gpt' }
    const provider: Provider = {
      ...newProvider('tts'), mode: 'custom', url: `${mockUrl}/tts-b`, tagLibrary: libA,
      body: JSON.stringify({ text: '$text', raw: '$raw', marked: '$marked', voice: '$voice', tone: '$tone', emotion: '$emotion', paralanguage: '$paralanguage' })
    }
    const voice: Voice = { id: 'voice', name: '测试', providerId: provider.id, voiceId: 'v-test', speed: 1 }
    const line: Segment = { id: 'line', source: '你好。', text: '你好。', roleId: 'narrator', locked: false }
    const chapter: Chapter = { id: 'chapter', title: '章节', segments: [line] }
    const book: Book = { id: 'book', title: '书籍', chapters: [chapter], roles: [], chapterId: chapter.id }
    const signal = new AbortController().signal
    const marked = '(laugh)你好<#0.50#>。'
    const validItem = { id: line.id, marked, tone: '轻快', emotion: '', paralanguage: 'laugh' }
    const generate = async (p: Provider, result: unknown) => {
      directionOverride = () => result
      return (await direct(llm, 'key', book, chapter, p, [line], signal))(line)
    }

    try {
      const inline = await generate(provider, { ...validItem, emotion: 'happy', paralanguage: null })
      await speak(provider, 'key', voice, line.text, signal, inline)
      expect(ttsB[0]).toEqual({ text: marked, raw: line.text, marked, voice: 'v-test', tone: '轻快', emotion: '', paralanguage: '' })
      await expect(speak(provider, 'key', voice, line.text, signal, { ...inline, emotion: 'happy' })).rejects.toThrow('字段 emotion 无效')

      const fields = { ...provider, tagMode: 'fields' as const }
      await expect(generate(fields, { ...validItem, emotion: 'happy' })).rejects.toThrow('字段 emotion 无效')
      await expect(generate(fields, { ...validItem, marked: null })).rejects.toThrow('字段 marked 无效')
      await expect(generate(provider, { ...validItem, marked: '你好<#1.001#>。' })).rejects.toThrow('无效停顿')
      await expect(generate({ ...fields, tagLibrary: libB }, { ...validItem, marked: '你好<#0.50#>。' })).rejects.toThrow('停顿未声明')
      expect(ttsB).toHaveLength(1)

      const independent = await generate(fields, validItem)
      await speak(fields, 'key', voice, line.text, signal, independent)
      expect(ttsB[1]).toEqual({ text: line.text, raw: line.text, marked, voice: 'v-test', tone: '轻快', emotion: '', paralanguage: 'laugh' })
    } finally {
      directionOverride = undefined
    }
  })
})

function reviewFixture() {
  const llm = { ...newProvider('llm'), url: `${mockUrl}/v1`, model: 'mock-gpt' }
  const tts = { ...newProvider('tts'), tagLibrary: libA }
  const segments: Segment[] = ['门轻轻开了。', '“等一下。”', '“我在这儿。”', '风吹了进来。', '她握紧了伞。', '“回去吧。”']
    .map((text, index) => ({ id: `line-${index}`, source: text, text, roleId: 'narrator', locked: false }))
  const chapter: Chapter = { id: 'chapter', title: '章节', segments }
  const book: Book = { id: 'book', title: '书籍', chapters: [chapter], chapterId: chapter.id,
    roles: [{ id: 'narrator', name: '旁白', aliases: [], voiceId: '', color: 0 }] }
  return { llm, tts, chapter, book, segments }
}

const unchanged = ({ id, text }: Pick<Segment, 'id' | 'text'>) => ({ id, marked: text })

describe('语音标签定向二次复核', () => {
  it('队列按行记录复核失败，同批成功行继续合成', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vn-tag-review-'))
    const db = new Library(dir, testCipher)
    try {
      const studio = new Studio(db, ffmpeg, () => {})
      const { llm, tts } = reviewFixture()
      await studio.dispatch({ type: 'provider', provider: llm })
      await studio.dispatch({ type: 'provider', provider: { ...tts, url: `${mockUrl}/v1` } })
      await studio.dispatch({ type: 'voice', voice: { id: 'v-a', name: 'A', providerId: tts.id, voiceId: 'v-a', speed: 1 } })
      await studio.dispatch({ type: 'create', title: '复核测试', text: '门轻轻开了。\n风吹了进来。' })
      await studio.dispatch({ type: 'role', role: { ...studio.book.roles[0], voiceId: 'v-a' } })
      for (const { id, text } of studio.book.chapters[0].segments) {
        await studio.dispatch({ type: 'line', id, text, roleId: 'narrator' })
      }
      const start = directionPrompts.length
      const speechStart = ttsA.length
      directionResponse = ({ lines }) => JSON.stringify(lines.map(line => ({ id: line.id,
        marked: `${line.text.startsWith('风') ? '(低声)' : '(laugh)'}${line.text}` })))

      await studio.dispatch({ type: 'synthesize', scope: {} })
      await studio.queue.wait()

      const [good, bad] = studio.book.chapters[0].segments
      expect(studio.queue.job).toMatchObject({ state: 'finished', total: 2, done: 2, failed: 1 })
      expect(directionPrompts).toHaveLength(start + 2)
      expect(directionPrompts[start + 1].lines.map(line => line.id)).toEqual([bad.id])
      expect(good.audio).toBeTruthy()
      expect(good.error).toBeUndefined()
      expect(bad.error).toContain('未声明标签「(低声)」')
      expect(bad.direction).toBeUndefined()
      expect(bad.audio).toBeUndefined()
      expect(ttsA.slice(speechStart)).toEqual([{ voice: 'v-a', input: '(laugh)门轻轻开了。' }])
    } finally {
      db.close()
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('只补试有问题的 ID，带上具体原因和上下文，且不能覆盖首轮成功行', async () => {
    const { llm, tts, chapter, book, segments } = reviewFixture()
    const [good, missing, malformed, duplicate, unauthorized, edited] = segments
    const marked = `(laugh)${good.text}<#0.5#>`
    const start = directionPrompts.length
    directionResponse = prompt => JSON.stringify(prompt.lines.some(line => line.reason)
      ? [unchanged(good), unchanged(missing), unchanged(malformed), unchanged(duplicate),
        { ...unchanged(unauthorized), marked: `<#100#>${unauthorized.text}` }, unchanged(edited)]
      : [{ id: good.id, marked, tone: '轻快', emotion: 'happy' },
        { id: 'unknown', marked: missing.text }, { marked: missing.text },
        { id: malformed.id, marked: 123, unexpected: true }, unchanged(duplicate), unchanged(duplicate),
        { ...unchanged(unauthorized), marked: `(低声)${unauthorized.text}` },
        { ...unchanged(edited), marked: edited.text + '！' }])
    const onReview = vi.fn(async () => { expect(directionPrompts.length).toBe(start + 1) })

    const read = await direct(llm, 'key', book, chapter, tts, segments, new AbortController().signal, onReview)

    expect(onReview).toHaveBeenCalledExactlyOnceWith(5)
    const [initial, retry] = directionPrompts.slice(start)
    expect(directionPrompts).toHaveLength(start + 2)
    expect(retry.system).toContain('只返回这次 lines 中的 id')
    expect(retry).toMatchObject({ library: initial.library, tagMode: initial.tagMode, allowPause: initial.allowPause,
      allowedTokens: initial.allowedTokens })
    expect(retry.lines.map(({ reason: _reason, ...line }) => line)).toEqual(initial.lines.slice(1))
    expect(retry.lines[0]).toMatchObject({ speaker: '旁白', before: [{ text: good.text }],
      after: [{ text: malformed.text }, { text: duplicate.text }] })
    expect(retry.lines.map(line => line.reason)).toEqual([
      expect.stringContaining('缺失或未知的 ID'), expect.stringMatching(/marked 无效.*额外字段/),
      expect.stringContaining('重复的片段 ID'), expect.stringContaining('未声明标签「(低声)」'), expect.stringContaining('改动了原文')
    ])
    expect(read(good)).toMatchObject({ marked, tone: '轻快', emotion: '', paralanguage: '' })
    for (const line of [missing, malformed, duplicate, edited]) expect(read(line).marked).toBe(line.text)
    expect(() => read(unauthorized)).toThrow('无效停顿')
    expect(() => read({ ...good, text: `${good.text}！` })).toThrow('片段或标签库已变更')
  })

  it.each([
    ['非数组结果', '{}', /JSON 数组/],
    ['暂时不可用', 503, /HTTP 503/],
    ['网络连接断开', null, /网络连接/]
  ] as const)('首轮%s时整批最多补试一次，仍缺失的行独立报错', async (_, response, reason) => {
    const { llm, tts, chapter, book, segments } = reviewFixture()
    const lines = segments.slice(0, 2)
    const start = directionPrompts.length
    directionResponse = () => directionPrompts.length === start + 1 ? response : JSON.stringify([unchanged(lines[0])])
    const onReview = vi.fn(async () => {})
    const read = await direct(llm, 'key', book, chapter, tts, lines, new AbortController().signal, onReview)
    expect(onReview).toHaveBeenCalledExactlyOnceWith(2)
    expect(directionPrompts).toHaveLength(start + 2)
    expect(directionPrompts[start + 1].lines.map(line => line.reason)).toEqual([expect.stringMatching(reason), expect.stringMatching(reason)])
    expect(read(lines[0]).marked).toBe(lines[0].text)
    expect(() => read(lines[1])).toThrow('缺少此片段 ID')
  })

  it.each([401, 403, 404, 400, 422])('HTTP %i 不补试', async status => {
    const { llm, tts, chapter, book, segments } = reviewFixture()
    const start = directionCalls
    directionResponse = () => status
    const onReview = vi.fn(async () => {})
    await expect(direct(llm, 'key', book, chapter, tts, segments, new AbortController().signal, onReview))
      .rejects.toThrow(`HTTP ${status}`)
    expect(directionCalls).toBe(start + 1)
    expect(onReview).not.toHaveBeenCalled()
  })

  it('配置无效不发请求，复核时被拒绝鉴权仍保留首轮成功行', async () => {
    const { llm, tts, chapter, book, segments } = reviewFixture()
    const lines = segments.slice(0, 2)
    const start = directionCalls
    const signal = new AbortController().signal
    const onReview = vi.fn(async () => {})
    await expect(direct({ ...llm, url: 'not-an-address' }, 'key', book, chapter, tts, lines, signal, onReview))
      .rejects.toThrow('模型服务 URL')
    expect(directionCalls).toBe(start)
    expect(onReview).not.toHaveBeenCalled()

    directionResponse = prompt => prompt.lines.length === 1 ? 401 : JSON.stringify([unchanged(lines[0])])
    const read = await direct(llm, 'key', book, chapter, tts, lines, signal, onReview)
    expect(directionCalls).toBe(start + 2)
    expect(onReview).toHaveBeenCalledExactlyOnceWith(1)
    expect(read(lines[0]).marked).toBe(lines[0].text)
    expect(() => read(lines[1])).toThrow('HTTP 401')
    try { read(lines[1]) } catch (error) { expect(isChatConfigurationError(error)).toBe(true) }
  })

  it('复核回调因暂停等候时，取消后不会开始第二次请求', async () => {
    const { llm, tts, chapter, book, segments } = reviewFixture()
    const start = directionCalls
    const controller = new AbortController()
    let startReview!: () => void
    let resume!: () => void
    const reviewStarted = new Promise<void>(resolve => { startReview = resolve })
    const gate = new Promise<void>(resolve => { resume = resolve })
    directionResponse = () => '[]'
    const result = direct(llm, 'key', book, chapter, tts, segments, controller.signal, async () => {
      startReview()
      await gate
    })
    await Promise.race([reviewStarted, result])
    expect(directionCalls).toBe(start + 1)
    controller.abort()
    resume()
    await expect(result).rejects.toMatchObject({ name: 'AbortError' })
    expect(directionCalls).toBe(start + 1)
  })
})
