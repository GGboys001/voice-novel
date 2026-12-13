import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { open, rename, rm, type FileHandle } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { RawAudio } from '../../shared/providers'
import type { Direction, Provider, Voice } from '../../shared/types'

export const sampleRate = 24_000

export function fingerprint(p: Provider, v: Voice, text: string, direction?: Direction): string {
  // 密钥由主进程单独保管；这里只取请求模板和影响音频选择的参数。
  const fields = [p.mode, p.url, p.model, p.headers, p.body, p.response, p.path, v.voiceId, v.speed, text,
    p.encoding ?? 'json', p.rawRate ?? 0, p.textLang ?? '', p.refLang ?? '', p.refText ?? '']
  if (p.tagLibrary?.trim() || direction) fields.push(p.tagLibrary ?? '', p.tagMode ?? 'inline', JSON.stringify(direction) ?? '')
  return createHash('sha256').update(JSON.stringify(fields)).digest('hex')
}

// WAV 可能带有 LIST、JUNK 等块，不能简单地跳过 44 字节。
export async function pcmRange(file: FileHandle) {
  const invalid = new Error('音频缓存无效或不完整，请重新合成。')
  const { size } = await file.stat()
  const buf = Buffer.alloc(16)
  async function read(at: number, bytes: number) {
    if ((await file.read(buf, 0, bytes, at)).bytesRead !== bytes) throw invalid
  }
  await read(0, 12)
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw invalid
  let pcm = false
  for (let pos = 12; pos + 8 <= size;) {
    await read(pos, 8)
    const tag = buf.toString('ascii', 0, 4)
    const length = buf.readUInt32LE(4)
    pos += 8
    if (pos + length > size) throw invalid
    if (tag === 'fmt ') {
      if (length < 16) throw invalid
      await read(pos, 16)
      pcm = buf.readUInt16LE(0) === 1 && buf.readUInt16LE(2) === 1 &&
        buf.readUInt32LE(4) === sampleRate && buf.readUInt16LE(14) === 16
    }
    if (tag === 'data') {
      if (!pcm || !length || length % 2) throw invalid
      return { offset: pos, length }
    }
    pos += length + length % 2
  }
  throw invalid
}

// TTS 输入仅允许从标准输入读取音频，禁用播放列表、外部文件和网络协议。
const audioFormats = 'wav,mp3,flac,ogg,aac,mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,aiff,amr,asf,caf'

export async function transcode<T>(
  ffmpeg: string, source: Buffer | AsyncIterable<Buffer>, output: string, codec: string[],
  signal: AbortSignal | undefined, verify: (temp: string) => Promise<T>, raw?: RawAudio
): Promise<T> {
  signal?.throwIfAborted()
  const target = resolve(output)
  const temp = join(dirname(target), `.voice-${randomUUID()}.tmp`)
  // raw 只在调用方明确知道响应是无文件头 PCM 时传入；其余情况仍按容器自动识别并限制可用格式。
  const input = raw
    ? ['-f', raw.format, '-ar', String(raw.rate), '-ac', String(raw.channels)]
    : Buffer.isBuffer(source) ? ['-format_whitelist', audioFormats] : ['-f', 's16le', '-ar', String(sampleRate), '-ac', '1']
  const child = spawn(ffmpeg, [
    '-nostdin', '-n', '-v', 'error', '-xerror', '-protocol_whitelist', 'pipe', ...input, '-i', 'pipe:0',
    '-map', '0:a:0', '-map_metadata', '-1', '-ar', String(sampleRate), '-ac', '1', ...codec, temp
  ], { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'], signal, killSignal: 'SIGKILL' })
  let log = ''
  child.stderr.setEncoding('utf8').on('data', chunk => { log = (log + chunk).slice(-2048) })
  // Windows 上要等 FFmpeg 关闭文件句柄，才能可靠地替换或清理临时文件。
  const closed = new Promise<void>((done, fail) => {
    let error: Error | undefined
    child.once('error', e => { error = e })
    child.once('close', code => {
      if (error) fail(error)
      else if (code !== 0) fail(new Error(`音频处理失败：${log.trim() || `FFmpeg ${code}`}`))
      else done()
    })
  })
  try {
    const feed = pipeline(Buffer.isBuffer(source) ? [source] : source, child.stdin, { signal })
    const [processResult, inputResult] = await Promise.allSettled([closed, feed])
    signal?.throwIfAborted()
    if (processResult.status === 'rejected') throw processResult.reason
    if (inputResult.status === 'rejected') throw inputResult.reason
    const result = await verify(temp)
    signal?.throwIfAborted()
    await rename(temp, target)
    return result
  } catch (error) {
    await rm(temp, { force: true })
    throw error
  }
}

export async function normalize(ffmpeg: string, input: Buffer, file: string, signal?: AbortSignal, raw?: RawAudio): Promise<number> {
  return transcode(ffmpeg, input, file, ['-c:a', 'pcm_s16le', '-f', 'wav'], signal, async temp => {
    const handle = await open(temp, 'r')
    try {
      const { length } = await pcmRange(handle)
      return length / (2 * sampleRate)
    } finally { await handle.close() }
  }, raw)
}
