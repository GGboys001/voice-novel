import { open, stat } from 'node:fs/promises'
import { extname } from 'node:path'
import { pcmRange, sampleRate, transcode } from './synthesize'

// 逐句打开缓存，按下游写入速度提供 PCM。命令行和缓冲区大小均与章节长度无关。
async function* samples(files: string[], gapBytes: number, signal?: AbortSignal) {
  const silence = Buffer.alloc(Math.min(gapBytes, 64 * 1024))
  for (const [index, path] of files.entries()) {
    signal?.throwIfAborted()
    const file = await open(path, 'r')
    try {
      const { offset, length } = await pcmRange(file)
      if (index) {
        for (let left = gapBytes; left > 0; left -= silence.length) {
          signal?.throwIfAborted()
          yield silence.subarray(0, left)
        }
      }
      signal?.throwIfAborted()
      const stream = file.createReadStream({ start: offset, end: offset + length - 1, autoClose: false, signal })
      yield* stream
      if (stream.bytesRead !== length) throw new Error('音频缓存读取不完整，请重新合成。')
    } finally { await file.close() }
  }
}

export async function exportAudio(ffmpeg: string, files: string[], output: string, gapMs: number, signal?: AbortSignal): Promise<void> {
  const ext = extname(output).toLowerCase()
  if (ext !== '.mp3' && ext !== '.wav') throw new Error('导出文件必须为 MP3 或 WAV。')
  if (!files.length) throw new Error('没有可导出的音频。')
  const gapBytes = Math.round(gapMs * sampleRate / 1000) * 2
  if (gapMs < 0 || !Number.isSafeInteger(gapBytes)) throw new Error('句间停顿无效。')
  const codec = ext === '.mp3'
    ? ['-c:a', 'libmp3lame', '-b:a', '128k', '-f', 'mp3']
    : ['-c:a', 'pcm_s16le', '-rf64', 'auto', '-f', 'wav']
  await transcode(ffmpeg, samples(files, gapBytes, signal), output, codec, signal, async temp => {
    if (!(await stat(temp)).size) throw new Error('导出的音频为空。')
  })
}
