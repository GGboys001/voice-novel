import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Library, type Cipher } from '../src/main/db'
import { Studio } from '../src/main/studio'
import { newProvider } from '../src/shared/providers'
import type { Job, Provider, Voice } from '../src/shared/types'

const ffmpeg = process.env.FFMPEG_PATH || resolve('node_modules/@ffmpeg-installer/win32-x64/ffmpeg.exe')

function makeWav(hz: number, duration = 0.2): Buffer {
  const dir = mkdtempSync(join(tmpdir(), 'vn-e2e-wav-'))
  try {
    const file = join(dir, 'tone.wav')
    execFileSync(
      ffmpeg,
      [
        '-nostdin',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        `sine=frequency=${hz}:sample_rate=24000:duration=${duration}`,
        '-ac',
        '1',
        '-f',
        'wav',
        file
      ],
      { windowsHide: true }
    )
    return readFileSync(file)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function measureHz(wav: Buffer, startMs: number): number {
  const dataOffset = wav.indexOf('data') + 8
  const samples = wav.subarray(dataOffset)
  let rising = 0
  for (let i = startMs * 48; i < (startMs + 100) * 48; i += 2) {
    if (samples.readInt16LE(i) <= 0 && samples.readInt16LE(i + 2) > 0) rising++
  }
  return rising * 10
}

const testCipher: Cipher = {
  encryptString: plain => Buffer.from(`enc:${plain}`, 'utf8'),
  decryptString: blob => {
    const raw = blob.toString('utf8')
    if (!raw.startsWith('enc:')) throw new Error('bad cipher')
    return raw.slice(4)
  }
}

const VOICE_TONES: Record<string, Buffer> = {}
let mockUrl = ''
let server: ReturnType<typeof createServer>
let ttsCalls: Array<{ voice: string; text: string }> = []
let failOnceText = ''

beforeAll(async () => {
  VOICE_TONES['v-narrator'] = makeWav(300)
  VOICE_TONES['v-lin'] = makeWav(500)
  VOICE_TONES['v-shen'] = makeWav(700)
  VOICE_TONES['v-shen-alt'] = makeWav(900)

  server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(Buffer.from(c))
    const body = Buffer.concat(chunks).toString('utf8')

    if (req.url === '/v1/chat/completions') {
      const payload = JSON.parse(body)
      const userPrompt = JSON.parse(payload.messages[1].content) as {
        lines: Array<{ id: string; text: string }>
      }
      const labels = userPrompt.lines.map(l => {
        if (l.text.includes('明天见')) return { id: l.id, speaker: '林澈' }
        if (l.text.includes('别忘了带伞')) return { id: l.id, speaker: '沈遥' }
        if (l.text.includes('谁在门口')) return { id: l.id, speaker: null } // 故意留一条待确认
        return { id: l.id, speaker: '旁白' }
      })
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(labels) } }] }))
      return
    }

    if (req.url === '/v1/audio/speech') {
      const payload = JSON.parse(body) as { voice: string; input: string }
      ttsCalls.push({ voice: payload.voice, text: payload.input })
      if (failOnceText && payload.input.includes(failOnceText)) {
        failOnceText = ''
        res.writeHead(503, { 'Content-Type': 'text/plain' })
        res.end('simulated transient failure')
        return
      }
      const wav = VOICE_TONES[payload.voice] ?? VOICE_TONES['v-narrator']
      res.writeHead(200, { 'Content-Type': 'audio/wav' })
      res.end(wav)
      return
    }

    res.writeHead(404)
    res.end('not found')
  })

  await new Promise<void>(resolve => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo
      mockUrl = `http://127.0.0.1:${addr.port}`
      resolve()
    })
  })
})

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()))
})

describe('本地模拟 LLM/TTS 端到端完整工作流', () => {
  it('导入两章 → 标注校对 → 绑定音色 → 试听 → 故障恢复 → 重启续做 → 换声复用 → 导出 WAV/MP3', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vn-e2e-studio-'))
    const events: Job[] = []

    let db: Library | null = null
    try {
      db = new Library(dir, testCipher)
      let studio = new Studio(db, ffmpeg, job => events.push(job))

      // 1. 配置模拟 LLM 与 TTS，以及 4 个音色
      const llm: Provider = {
        ...newProvider('llm'),
        id: 'mock-llm',
        name: '本地模拟 LLM',
        url: `${mockUrl}/v1`,
        model: 'mock-gpt'
      }
      const tts: Provider = {
        ...newProvider('tts'),
        id: 'mock-tts',
        name: '本地模拟 TTS',
        url: `${mockUrl}/v1`,
        model: 'mock-tts-1'
      }
      await studio.dispatch({ type: 'provider', provider: llm, key: 'mock-llm-key' })
      await studio.dispatch({ type: 'provider', provider: tts, key: 'mock-tts-key' })

      const voices: Voice[] = [
        { id: 'voice-narrator', name: '旁白音色', providerId: tts.id, voiceId: 'v-narrator', speed: 1 },
        { id: 'voice-lin', name: '林澈音色', providerId: tts.id, voiceId: 'v-lin', speed: 1 },
        { id: 'voice-shen', name: '沈遥音色', providerId: tts.id, voiceId: 'v-shen', speed: 1 },
        { id: 'voice-shen-alt', name: '沈遥新音色', providerId: tts.id, voiceId: 'v-shen-alt', speed: 1 }
      ]
      for (const voice of voices) {
        await studio.dispatch({ type: 'voice', voice })
      }

      // 2. 导入两章原创短篇
      const story = [
        '第一章 雨夜车站',
        '雨点敲打着玻璃窗。',
        '“明天见。”',
        '“别忘了带伞。”',
        '第二章 晨光微露',
        '天边泛起鱼肚白。',
        '“谁在门口？”'
      ].join('\n')
      await studio.dispatch({ type: 'create', title: '车站短篇', text: story })
      expect(studio.book.chapters).toHaveLength(2)

      // 3. LLM 标注说话人（包含 1 条模型无法确定的待确认句）
      await studio.dispatch({ type: 'analyze', scope: {} })
      await studio.queue.wait()
      expect(studio.queue.job?.state).toBe('finished')
      expect(studio.queue.job?.failed).toBe(1)

      const ch1 = studio.book.chapters[0]
      const ch2 = studio.book.chapters[1]
      const linRole = studio.book.roles.find(r => r.name === '林澈')!
      const shenRole = studio.book.roles.find(r => r.name === '沈遥')!
      expect(linRole).toBeTruthy()
      expect(shenRole).toBeTruthy()

      // 人工校对第二章的待确认句 -> 指派给沈遥并锁定
      const pendingLine = ch2.segments.find(s => !s.roleId)!
      expect(pendingLine.text).toContain('谁在门口')
      await studio.dispatch({
        type: 'line',
        id: pendingLine.id,
        roleId: shenRole.id,
        text: pendingLine.text
      })
      expect(ch2.segments.find(s => s.id === pendingLine.id)?.locked).toBe(true)

      // 4. 旁白和两名角色绑定不同音色
      await studio.dispatch({
        type: 'role',
        role: { ...studio.book.roles.find(r => r.id === 'narrator')!, voiceId: 'voice-narrator' }
      })
      await studio.dispatch({ type: 'role', role: { ...linRole, voiceId: 'voice-lin' } })
      await studio.dispatch({ type: 'role', role: { ...shenRole, voiceId: 'voice-shen' } })

      // 5. 试听音色
      const preview = await studio.preview(voices[1], '你好，这是一段试听。')
      expect(preview.mime).toBe('audio/wav')
      expect(Math.abs(measureHz(Buffer.from(preview.bytes), 40) - 500)).toBeLessThanOrEqual(20)

      // 6. 模拟合成失败并恢复
      ttsCalls = []
      failOnceText = '明天见'
      await studio.dispatch({ type: 'synthesize', scope: { chapterId: ch1.id } })
      await studio.queue.wait()
      expect(studio.queue.job?.failed).toBe(1)
      expect(ch1.segments.filter(s => !!s.audio)).toHaveLength(2)
      expect(ch1.segments.find(s => s.text.includes('明天见'))?.error).toBeTruthy()

      // 仅重试失败项 -> 应当只请求 1 次 TTS
      ttsCalls = []
      await studio.dispatch({ type: 'synthesize', scope: { chapterId: ch1.id, failedOnly: true } })
      await studio.queue.wait()
      expect(ttsCalls).toHaveLength(1)
      expect(ch1.segments.every(s => !!s.audio)).toBe(true)

      // 7. 模拟中途崩溃重启续做（把 running 状态写入数据库后重启 Studio）
      const runningJob: Job = {
        kind: 'synthesize',
        scope: {},
        state: 'running',
        done: 3,
        total: 5,
        failed: 0,
        message: ''
      }
      db.save(studio.book, runningJob)
      db.close()

      db = new Library(dir, testCipher)
      studio = new Studio(db, ffmpeg, job => events.push(job))
      expect(studio.queue.job?.state).toBe('interrupted')
      expect(studio.book.chapters[0].segments.every(s => !!s.audio)).toBe(true)
      expect(studio.book.chapters[1].segments.every(s => !s.audio)).toBe(true)

      // 继续合成整书：第一章 3 句应全部复用缓存，只合成第二章的 2 句！
      ttsCalls = []
      await studio.dispatch({ type: 'synthesize', scope: {} })
      await studio.queue.wait()
      expect(ttsCalls).toHaveLength(2)
      expect(studio.book.chapters.flatMap(c => c.segments).every(s => !!s.audio)).toBe(true)

      const ch1NarratorHash = studio.book.chapters[0].segments[0].audio
      const ch1LinHash = studio.book.chapters[0].segments[1].audio

      // 8. 更换「沈遥」的音色 -> 仅沈遥的 2 句缓存失效，旁白和林澈的音频保持复用！
      const currentShen = studio.book.roles.find(r => r.name === '沈遥')!
      await studio.dispatch({ type: 'role', role: { ...currentShen, voiceId: 'voice-shen-alt' } })
      expect(studio.book.chapters[0].segments[0].audio).toBe(ch1NarratorHash)
      expect(studio.book.chapters[0].segments[1].audio).toBe(ch1LinHash)
      expect(studio.book.chapters[0].segments[2].audio).toBeUndefined()
      expect(studio.book.chapters[1].segments[1].audio).toBeUndefined()

      ttsCalls = []
      await studio.dispatch({ type: 'synthesize', scope: {} })
      await studio.queue.wait()
      expect(ttsCalls).toHaveLength(2)
      expect(ttsCalls.every(c => c.voice === 'v-shen-alt')).toBe(true)

      // 9. 导出整书 WAV 和 MP3，核对顺序、停顿、时长和各句频率
      const allLines = studio.book.chapters.flatMap(c => c.segments)
      const outWav = join(dir, '车站短篇.wav')
      const outMp3 = join(dir, '车站短篇.mp3')
      await studio.dispatch(
        { type: 'export', scope: {}, format: 'wav', gapMs: 100, separate: false },
        [{ file: outWav, lines: allLines, gap: 100 }]
      )
      await studio.queue.wait()
      expect(studio.queue.job?.state).toBe('finished')

      const wavBuf = await readFile(outWav)
      // 5 句 * 0.2s + 4 个 0.1s 停顿 = 1.4s = 1.4 * 48000 bytes PCM
      const dataStart = wavBuf.indexOf('data') + 8
      expect(wavBuf.length - dataStart).toBe(1400 * 48)
      // 第 1 句 0..200ms 旁白(300Hz)，第 2 句 300..500ms 林澈(500Hz)，第 3 句 600..800ms 沈遥新音色(900Hz)
      expect(Math.abs(measureHz(wavBuf, 40) - 300)).toBeLessThanOrEqual(20)
      expect(Math.abs(measureHz(wavBuf, 340) - 500)).toBeLessThanOrEqual(20)
      expect(Math.abs(measureHz(wavBuf, 640) - 900)).toBeLessThanOrEqual(20)

      await studio.dispatch(
        { type: 'export', scope: {}, format: 'mp3', gapMs: 100, separate: false },
        [{ file: outMp3, lines: allLines, gap: 100 }]
      )
      await studio.queue.wait()
      expect((await stat(outMp3)).size).toBeGreaterThan(2000)

      db.close()
      db = null
    } finally {
      try { db?.close() } catch { /* ignore */ }
      await rm(dir, { recursive: true, force: true })
    }
  }, 30000)
})
