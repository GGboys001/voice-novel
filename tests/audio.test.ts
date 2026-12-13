import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { exportAudio } from '../src/main/audio/export'
import { fingerprint, normalize } from '../src/main/audio/synthesize'
import { resolveVoice, scopeLines, summarize } from '../src/shared/audio'
import type { Book, Provider, Segment, Settings, Voice } from '../src/shared/types'

const provider: Provider = {
  id: 'p', name: '朗读', kind: 'tts', mode: 'custom', url: 'https://example.invalid/speech',
  model: 'model', timeout: 60, headers: '{"Authorization":"Bearer $key"}',
  body: '{"input":"$text","voice":"$voice","speed":"$speed"}', response: 'binary', path: '', hasKey: true
}
const voice: Voice = { id: 'v', name: '清音', voiceId: 'qing', providerId: 'p', speed: 1 }

it('缓存指纹只跟随合成参数变化，不受显示名、密钥状态与超时影响', () => {
  const text = '来信。'
  const key = fingerprint(provider, voice, text)
  expect(key).toMatch(/^[0-9a-f]{64}$/)
  const renamed = { ...provider, name: '新名称', key: 'ignored', hasKey: false, timeout: 120 }
  expect(fingerprint(renamed, { ...voice, name: '改名' }, text)).toBe(key)
  for (const patch of [{ url: 'https://example.invalid/other' }, { model: 'm2' }, { body: '{}' },
    { headers: '{"Language":"fr"}' }, { mode: 'openai' }, { response: 'base64', path: 'data' }] as const) {
    expect(fingerprint({ ...provider, ...patch }, voice, text)).not.toBe(key)
  }
  expect(fingerprint(provider, { ...voice, voiceId: 'alt' }, text)).not.toBe(key)
  expect(fingerprint(provider, { ...voice, speed: 1.1 }, text)).not.toBe(key)
  expect(fingerprint(provider, voice, text + '。')).not.toBe(key)
})

it('按书、章、句和状态筛选，区分待确认、音色失效、已完成及单句重做', () => {
  const settings: Settings = { providers: [provider], voices: [voice], llmId: '' }
  const line = (id: string, roleId: string, text: string): Segment => ({ id, source: text, text, roleId, locked: false })
  const ready = { ...line('1', 'narrator', '已生成'), audio: 'cached' }
  const missing = line('2', 'guest', '没有音色')
  const pending = { ...line('3', '', '未确认'), error: '无法判断' }
  const failed = { ...line('4', 'narrator', '重试'), error: '合成失败' }
  const book: Book = {
    id: 'book', title: '书', chapterId: 'a', roles: [
      { id: 'narrator', name: '旁白', aliases: [], color: 0, voiceId: 'v' },
      { id: 'guest', name: '客人', aliases: [], color: 1, voiceId: 'deleted' }
    ], chapters: [
      { id: 'a', title: '甲', segments: [ready, missing] },
      { id: 'b', title: '乙', segments: [pending, failed] }
    ]
  }
  expect(resolveVoice(book, settings, ready)).toEqual({ provider, voice })
  expect(resolveVoice(book, { ...settings, providers: [{ ...provider, kind: 'llm' }] }, ready)).toBeUndefined()
  expect(resolveVoice(book, settings, missing)).toBeUndefined()
  expect(scopeLines(book, { chapterId: 'a' })).toEqual([ready, missing])
  expect(scopeLines(book, { chapterId: 'b', segmentId: '1' })).toEqual([])
  expect(scopeLines(book, { failedOnly: true })).toEqual([pending, failed])
  expect(scopeLines(book, { failedOnly: true, onlyPending: true })).toEqual([pending])
  expect(summarize(book, settings, {})).toEqual({ total: 4, ready: 1, pending: 1, unbound: 1, failed: 2, chars: 2 })
  expect(summarize(book, settings, { segmentId: '1' })).toMatchObject({ total: 1, ready: 1, chars: 3 })
})

const ffmpeg = process.env.FFMPEG_PATH || resolve('node_modules/@ffmpeg-installer/win32-x64/ffmpeg.exe')
function run(...args: string[]) {
  return execFileSync(ffmpeg, ['-nostdin', '-v', 'error', ...args], { windowsHide: true })
}
function sine(hz: number, format = 'wav', duration = 0.2) {
  if (format !== 'wav') {
    return run('-f', 'lavfi', '-i', `sine=frequency=${hz}:sample_rate=48000:duration=${duration}`,
      '-ac', '2', '-f', format, 'pipe:1')
  }
  const dir = mkdtempSync(join(tmpdir(), 'vn-sine-'))
  try {
    const file = join(dir, 'sine.wav')
    run('-f', 'lavfi', '-i', `sine=frequency=${hz}:sample_rate=48000:duration=${duration}`,
      '-ac', '2', '-f', 'wav', file)
    return readFileSync(file)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// 独立检查容器和 PCM 参数，避免仅用被测模块自己的解码逻辑验证结果。
function pcm(wav: Buffer) {
  expect(wav.toString('ascii', 0, 4)).toBe('RIFF')
  expect(wav.toString('ascii', 8, 12)).toBe('WAVE')
  const fmt = wav.indexOf('fmt ') + 8
  expect(wav.readUInt16LE(fmt)).toBe(1)
  expect(wav.readUInt16LE(fmt + 2)).toBe(1)
  expect(wav.readUInt32LE(fmt + 4)).toBe(24000)
  expect(wav.readUInt16LE(fmt + 14)).toBe(16)
  const start = wav.indexOf('data') + 8
  expect(wav.readUInt32LE(start - 4)).toBe(wav.length - start)
  return wav.subarray(start)
}

function frequency(samples: Buffer, startMs: number) {
  let rising = 0
  for (let i = startMs * 48; i < (startMs + 100) * 48; i += 2) {
    if (samples.readInt16LE(i) <= 0 && samples.readInt16LE(i + 2) > 0) rising++
  }
  return rising * 10
}

describe('真实 FFmpeg 音频处理', () => {
  let dir: string
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'Voice Novel 音频-')) })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

  it.each(['wav', 'mp3', 'flac', 'ogg'])('将 48 kHz 双声道 %s 正弦波转换为单声道 24 kHz s16 WAV', async format => {
    const dest = join(dir, '缓存 1.wav')
    const duration = await normalize(ffmpeg, sine(400, format), dest)
    const samples = pcm(await readFile(dest))
    expect(duration).toBe(samples.length / 48000)
    expect(Math.abs(duration - 0.2)).toBeLessThan(0.06) // 有损格式允许编码器延迟
    expect(Math.abs(frequency(samples, 60) - 400)).toBeLessThanOrEqual(10)
  })

  it('按指定顺序导出 WAV 和 MP3，仅在两句之间插入停顿，并替换已有文件', async () => {
    const a = join(dir, "A '高音'.wav"), b = join(dir, 'B 低音.wav')
    await normalize(ffmpeg, sine(800), a)
    await normalize(ffmpeg, sine(400), b)
    const wav = join(dir, '第一章 配音.WAV'), mp3 = join(dir, '第二章 配音.mp3')
    await writeFile(wav, '原文件')
    await exportAudio(ffmpeg, [b, a], wav, 125)
    const samples = pcm(await readFile(wav))
    expect(samples.equals(Buffer.concat([pcm(await readFile(b)), Buffer.alloc(125 * 48), pcm(await readFile(a))]))).toBe(true)
    await exportAudio(ffmpeg, [a, b], mp3, 125)
    const decoded = run('-f', 'mp3', '-i', mp3, '-f', 's16le', 'pipe:1')
    expect(Math.abs(decoded.length / 48000 - 0.525)).toBeLessThan(0.05)
    expect(Math.abs(frequency(decoded, 60) - 800)).toBeLessThanOrEqual(10)
    expect(Math.abs(frequency(decoded, 385) - 400)).toBeLessThanOrEqual(10)
    expect(decoded.subarray(245 * 48, 300 * 48).every(byte => byte === 0)).toBe(true)
  })

  it('路径总长度超过 Windows 命令行上限也能无间隙拼接', async () => {
    const file = join(dir, '中文长路径 '.repeat(16) + '.wav')
    await normalize(ffmpeg, sine(800, 'wav', 0.02), file)
    const files = Array<string>(Math.ceil(34000 / file.length)).fill(file)
    const output = join(dir, '长章.wav')
    await exportAudio(ffmpeg, files, output, 0)
    expect(pcm(await readFile(output)).length).toBe(files.length * 20 * 48)
  }, 20000)

  it('拒绝无效数据、空音频和引用本地文件的播放列表，保留旧缓存', async () => {
    const dest = join(dir, '旧缓存.wav')
    await normalize(ffmpeg, sine(400), dest)
    const old = await readFile(dest)
    const empty = old.subarray(0, old.indexOf('data') + 8)
    const playlist = Buffer.from(`ffconcat version 1.0\nfile '${dest.replaceAll('\\', '/')}'\n`)
    for (const input of [Buffer.from('not audio'), empty, playlist]) {
      await expect(normalize(ffmpeg, input, dest)).rejects.toThrow()
    }
    expect((await readFile(dest)).equals(old)).toBe(true)
    expect(await readdir(dir)).toEqual(['旧缓存.wav'])
  })

  it('导出中途读到损坏缓存、取消或进程启动失败均不破坏目标或遗留临时文件', async () => {
    const file = join(dir, 'cache.wav'), dest = join(dir, 'out.mp3')
    await normalize(ffmpeg, sine(800), file)
    await writeFile(dest, '原文件')
    await expect(exportAudio(ffmpeg, [file, dest], dest, 90)).rejects.toThrow()
    await expect(exportAudio(join(dir, 'missing.exe'), [file], dest, 0)).rejects.toThrow()
    const controller = new AbortController()
    const writing = exportAudio(ffmpeg, Array<string>(10000).fill(file), dest, 125, controller.signal)
    const converting = normalize(ffmpeg, sine(400), file, controller.signal)
    controller.abort()
    await Promise.all([
      expect(writing).rejects.toMatchObject({ name: 'AbortError' }),
      expect(converting).rejects.toMatchObject({ name: 'AbortError' })
    ])
    expect(await readFile(dest, 'utf8')).toBe('原文件')
    expect((await readdir(dir)).sort()).toEqual(['cache.wav', 'out.mp3'])
  })
})

it('导出在启动编码器前拒绝空列表、无效格式和非法停顿', async () => {
  await expect(exportAudio('', [], 'out.wav', 0)).rejects.toThrow('没有可导出')
  await expect(exportAudio('', ['a.wav'], 'out.txt', 0)).rejects.toThrow('MP3 或 WAV')
  for (const gap of [-1, NaN, Infinity]) {
    await expect(exportAudio('', ['a.wav'], 'out.wav', gap)).rejects.toThrow('停顿无效')
  }
})
