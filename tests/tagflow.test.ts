import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Library, type Cipher } from '../src/main/db'
import { Studio } from '../src/main/studio'
import { validDirection } from '../src/shared/direction'
import { newProvider } from '../src/shared/providers'
import type { Provider, Segment, Voice } from '../src/shared/types'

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

const libA = '[轻笑] 笑着说\n[轻快] 语气轻快'
const libB = '[低声] 压低声音\n[叹气] 轻叹'

type PromptLine = { id: string; text: string; speaker: string | null; before?: unknown[]; after?: unknown[] }
type TtsB = { voice: string; text: string; tone: string; emotion: string; paralanguage: string }
let mockUrl = ''
let server: ReturnType<typeof createServer>
let roleCalls = 0
let directionCalls = 0
let lastDirectionPrompt: { library: string; lines: PromptLine[] } | null = null
let directionOverride: ((line: PromptLine, tags: string[]) => unknown) | undefined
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
      const prompt = JSON.parse(JSON.parse(body).messages[1].content) as
        | { lines: PromptLine[] }
        | { library: string; lines: PromptLine[] }
      if ('library' in prompt) {
        directionCalls++
        lastDirectionPrompt = prompt
        const tags = [...prompt.library.matchAll(/^\[([^\[\]]+)\]/gm)].map(m => m[1])
        const items = prompt.lines.map(line => {
          if (directionOverride) return directionOverride(line, tags)
          if (line.text.includes('明天见')) {
            return { id: line.id, marked: `[${tags[0]}]${line.text}`, tone: tags[1] ?? '', emotion: '', paralanguage: '' }
          }
          if (line.text.includes('别忘了带伞')) {
            return { id: line.id, marked: `[${tags[0]}]${line.text}`, tone: '', emotion: '', paralanguage: tags[0] }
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

      // 角色标注按章分批；此时还没有绑定音色，不应发起任何语音标签请求
      await studio.dispatch({ type: 'analyze', scope: {} })
      await studio.queue.wait()
      expect(roleCalls).toBe(2)
      expect(directionCalls).toBe(0)

      const shen = role('沈遥')
      const pending = all().find(l => !l.roleId)!
      expect(pending.text).toContain('谁在门口')
      await studio.dispatch({ type: 'line', id: pending.id, roleId: shen.id, text: pending.text })
      expect(all().find(l => l.id === pending.id)?.locked).toBe(true)

      await studio.dispatch({ type: 'role', role: { ...studio.book.roles.find(r => r.id === 'narrator')!, voiceId: 'voice-a' } })
      await studio.dispatch({ type: 'role', role: { ...role('林澈'), voiceId: 'voice-a' } })
      await studio.dispatch({ type: 'role', role: { ...shen, voiceId: 'voice-b' } })

      // 配音前自动补标：按绑定的 TTS 分组调用 LLM，每章每组一次
      await studio.dispatch({ type: 'synthesize', scope: {} })
      await studio.queue.wait()
      expect(studio.queue.job?.state).toBe('finished')
      expect(studio.queue.job?.failed).toBe(0)
      expect(directionCalls).toBe(4)
      expect(all().every(l => !!l.audio && !!l.direction)).toBe(true)
      // 提示词带标签库、说话人和前后文
      expect(lastDirectionPrompt?.library).toBe(libB)
      expect(lastDirectionPrompt?.lines[0].speaker).toBe('沈遥')
      expect(Array.isArray(lastDirectionPrompt?.lines[0].before)).toBe(true)
      expect(Array.isArray(lastDirectionPrompt?.lines[0].after)).toBe(true)

      // A 为行内模式：带标签文本直接作为朗读文本；B 为字段模式：正文保持原文，标签走独立字段
      expect(find('明天见').direction).toMatchObject({ marked: '[轻笑]“明天见。”', tone: '轻快', emotion: '', paralanguage: '' })
      expect(find('别忘了带伞').direction).toMatchObject({ marked: '[低声]“别忘了带伞。”', tone: '', emotion: '', paralanguage: '低声' })
      expect(ttsA).toHaveLength(3)
      expect(ttsA.find(c => c.input.includes('明天见'))?.input).toBe('[轻笑]“明天见。”')
      expect(ttsA.filter(c => !c.input.includes('明天见')).every(c => !c.input.includes('['))).toBe(true)
      expect(ttsB).toHaveLength(2)
      expect(ttsB.find(c => c.text.includes('别忘了带伞'))).toMatchObject({ text: '“别忘了带伞。”', tone: '', emotion: '', paralanguage: '低声' })
      expect(ttsB.every(c => !c.text.includes('['))).toBe(true)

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
      directionOverride = line => ({ id: line.id, marked: `${line.text}！`, tone: '', emotion: '', paralanguage: '' })
      await studio.dispatch({ type: 'direct', scope: { segmentId: find('明天见').id } })
      await studio.queue.wait()
      expect(studio.queue.job?.failed).toBe(1)
      expect(find('明天见').error).toContain('语音标记')
      expect(find('明天见').direction).toEqual(oldDirection)
      expect(ttsA).toHaveLength(0)

      // 模型使用了标签库之外的标签，同样拒绝
      directionOverride = line => ({ id: line.id, marked: `[偷笑]${line.text}`, tone: '', emotion: '', paralanguage: '' })
      await studio.dispatch({ type: 'direct', scope: { segmentId: find('明天见').id } })
      await studio.queue.wait()
      expect(find('明天见').direction).toEqual(oldDirection)
      expect(ttsA).toHaveLength(0)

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
})
