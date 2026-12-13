import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Library, type Cipher } from '../src/main/db'
import { fingerprint, normalize } from '../src/main/audio/synthesize'
import { chat, listModels, speak } from '../src/main/providers'
import { Studio } from '../src/main/studio'
import {
  anthropicVersion,
  modelsEndpoint,
  newProvider,
  validateProvider,
  withMode
} from '../src/shared/providers'
import type { Provider, Voice } from '../src/shared/types'

const ffmpeg = process.env.FFMPEG_PATH || resolve('node_modules/@ffmpeg-installer/win32-x64/ffmpeg.exe')

/** 生成指定采样率、声道数与时长的 16 位有符号小端原始 PCM 正弦波（无文件头） */
function rawSinePcm(hz: number, rate: number, channels: number, durationSec: number): Buffer {
  const frames = Math.round(rate * durationSec)
  const buf = Buffer.alloc(frames * channels * 2)
  for (let i = 0; i < frames; i++) {
    const sample = Math.round(Math.sin((2 * Math.PI * hz * i) / rate) * 16000)
    for (let c = 0; c < channels; c++) {
      buf.writeInt16LE(sample, (i * channels + c) * 2)
    }
  }
  return buf
}

let baseUrl = ''
let server: ReturnType<typeof createServer>
let lastRequest: {
  method: string
  url: string
  headers: IncomingMessage['headers']
  body: string
} | null = null

beforeAll(async () => {
  server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(Buffer.from(chunk))
    const body = Buffer.concat(chunks).toString('utf8')
    const url = req.url ?? ''
    lastRequest = { method: req.method ?? '', url, headers: req.headers, body }

    // Anthropic Messages
    if (url === '/v1/messages') {
      const parsed = JSON.parse(body)
      const prompt = parsed.messages?.[0]?.content ?? ''
      res.writeHead(200, { 'Content-Type': 'application/json' })
      if (prompt === 'TRUNC_MAX') {
        res.end(JSON.stringify({ stop_reason: 'max_tokens', content: [{ type: 'text', text: '半截' }] }))
        return
      }
      if (prompt === 'TRUNC_CTX') {
        res.end(JSON.stringify({ stop_reason: 'model_context_window_exceeded', content: [] }))
        return
      }
      if (prompt === 'REFUSE') {
        res.end(JSON.stringify({ stop_reason: 'refusal', content: [] }))
        return
      }
      res.end(
        JSON.stringify({
          stop_reason: 'end_turn',
          content: [
            { type: 'thinking', thinking: '内部思考不应输出' },
            { type: 'text', text: `sys:${parsed.system}|` },
            { type: 'text', text: `usr:${prompt}` }
          ]
        })
      )
      return
    }

    // Anthropic Models (2 pages)
    if (url.startsWith('/v1/models')) {
      const parsedUrl = new URL(url, 'http://127.0.0.1')
      const after = parsedUrl.searchParams.get('after_id')
      res.writeHead(200, { 'Content-Type': 'application/json' })
      if (!after) {
        res.end(
          JSON.stringify({
            data: [{ id: 'claude-b', display_name: 'Claude B' }],
            has_more: true
          })
        )
      } else {
        res.end(
          JSON.stringify({
            data: [{ id: 'claude-a', display_name: 'Claude A' }],
            has_more: false
          })
        )
      }
      return
    }

    // Gemini generateContent (LLM & TTS)
    if (url.startsWith('/v1beta/models/') && url.endsWith(':generateContent')) {
      const parsed = JSON.parse(body)
      const isAudio = parsed.generationConfig?.responseModalities?.includes('AUDIO')
      res.writeHead(200, { 'Content-Type': 'application/json' })
      if (isAudio) {
        const text = parsed.contents?.[0]?.parts?.[0]?.text ?? ''
        const voiceName = parsed.generationConfig?.speechConfig?.voiceConfig?.prebuiltVoiceConfig?.voiceName
        if (text === 'CUSTOM_RATE') {
          const pcm = rawSinePcm(440, 16000, 2, 0.2)
          res.end(
            JSON.stringify({
              candidates: [
                {
                  finishReason: 'STOP',
                  content: {
                    parts: [{ inlineData: { mimeType: 'audio/L16; rate=16000; channels=2', data: pcm.toString('base64') } }]
                  }
                }
              ]
            })
          )
          return
        }
        const pcm = rawSinePcm(440, 24000, 1, 0.25)
        res.end(
          JSON.stringify({
            candidates: [
              {
                finishReason: 'STOP',
                content: {
                  parts: [
                    { text: voiceName },
                    { inlineData: { mimeType: 'audio/L16; rate=24000', data: pcm.toString('base64') } }
                  ]
                }
              }
            ]
          })
        )
        return
      }

      const prompt = parsed.contents?.[0]?.parts?.[0]?.text ?? ''
      if (prompt === 'BLOCK') {
        res.end(JSON.stringify({ promptFeedback: { blockReason: 'SAFETY' } }))
        return
      }
      if (prompt === 'TRUNC') {
        res.end(
          JSON.stringify({
            candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '截断' }] } }]
          })
        )
        return
      }
      if (prompt === 'OTHER_REASON') {
        res.end(
          JSON.stringify({
            candidates: [{ finishReason: 'RECITATION', content: { parts: [{ text: '' }] } }]
          })
        )
        return
      }
      res.end(
        JSON.stringify({
          candidates: [
            {
              finishReason: 'STOP',
              content: {
                parts: [
                  { text: '草稿思考', thought: true },
                  { text: `g-sys:${parsed.systemInstruction?.parts?.[0]?.text}|` },
                  { text: `g-usr:${prompt}` }
                ]
              }
            }
          ]
        })
      )
      return
    }

    // Gemini Models (2 pages, mixed methods)
    if (url.startsWith('/v1beta/models')) {
      const parsedUrl = new URL(url, 'http://127.0.0.1')
      const token = parsedUrl.searchParams.get('pageToken')
      res.writeHead(200, { 'Content-Type': 'application/json' })
      if (!token) {
        res.end(
          JSON.stringify({
            models: [
              { name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/embedding-001', displayName: 'Embedding', supportedGenerationMethods: ['embedContent'] }
            ],
            nextPageToken: 'p2'
          })
        )
      } else {
        res.end(
          JSON.stringify({
            models: [
              { name: 'models/gemini-2.5-pro', displayName: 'Gemini 2.5 Pro', supportedGenerationMethods: ['generateContent'] }
            ]
          })
        )
      }
      return
    }

    // Ollama chat & tags
    if (url === '/api/chat') {
      const parsed = JSON.parse(body)
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ message: { content: `ollama:${parsed.model}:${parsed.stream}:${parsed.messages[1].content}` } }))
      return
    }
    if (url === '/api/tags') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ models: [{ name: 'qwen2.5:7b' }, { name: 'llama3.2:3b' }] }))
      return
    }

    // OpenAI Models
    if (url === '/openai/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ data: [{ id: 'gpt-4o-mini' }, { id: 'deepseek-chat' }] }))
      return
    }

    // GPT-SoVITS TTS
    if (url === '/tts') {
      const parsed = JSON.parse(body)
      res.writeHead(200, { 'Content-Type': 'audio/wav' })
      res.end(Buffer.from(JSON.stringify(parsed)))
      return
    }

    // Custom form-encoded TTS returning raw 16kHz PCM
    if (url === '/custom/form-tts') {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' })
      res.end(rawSinePcm(330, 16000, 1, 0.2))
      return
    }

    // Custom base64 TTS returning raw 16kHz PCM
    if (url === '/custom/raw-b64') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ audio: rawSinePcm(330, 16000, 1, 0.2).toString('base64') }))
      return
    }

    res.writeHead(404)
    res.end('not found')
  })

  await new Promise<void>(resolve => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo
      baseUrl = `http://127.0.0.1:${addr.port}`
      resolve()
    })
  })
})

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()))
})

describe('1.2.0 多接入方式与本地部署', () => {
  it('Anthropic LLM 请求头、拼接文本块与截断/拒绝错误处理', async () => {
    const p: Provider = { ...newProvider('llm', 'anthropic'), url: baseUrl, model: 'claude-sonnet-4-6', hasKey: true }
    const out = await chat(p, 'sk-ant-test', '系统', '你好')
    expect(out).toBe('sys:系统|usr:你好')
    expect(lastRequest?.url).toBe('/v1/messages')
    expect(lastRequest?.headers['x-api-key']).toBe('sk-ant-test')
    expect(lastRequest?.headers['anthropic-version']).toBe(anthropicVersion)

    await expect(chat(p, 'sk-ant-test', 's', 'TRUNC_MAX')).rejects.toThrow('截断')
    await expect(chat(p, 'sk-ant-test', 's', 'TRUNC_CTX')).rejects.toThrow('截断')
    await expect(chat(p, 'sk-ant-test', 's', 'REFUSE')).rejects.toThrow('拒绝')
  })

  it('Gemini LLM 跳过 thought 块，正确处理拒绝、截断与 finishReason', async () => {
    const p: Provider = {
      ...newProvider('llm', 'gemini'),
      url: `${baseUrl}/v1beta?ignored=1#frag`,
      model: 'models/gemini-2.5-flash',
      hasKey: true
    }
    const out = await chat(p, 'g-key', '系统', '正文')
    expect(out).toBe('g-sys:系统|g-usr:正文')
    expect(lastRequest?.url).toBe('/v1beta/models/gemini-2.5-flash:generateContent')
    expect(lastRequest?.headers['x-goog-api-key']).toBe('g-key')

    await expect(chat(p, 'g-key', 's', 'BLOCK')).rejects.toThrow('拒绝')
    await expect(chat(p, 'g-key', 's', 'TRUNC')).rejects.toThrow('截断')
    await expect(chat(p, 'g-key', 's', 'OTHER_REASON')).rejects.toThrow('RECITATION')
  })

  it('Gemini TTS 原始 PCM 经真实 FFmpeg normalize 转为 24kHz 单声道 WAV', async () => {
    const p: Provider = {
      ...newProvider('tts', 'gemini'),
      url: `${baseUrl}/v1beta`,
      model: 'gemini-2.5-flash-preview-tts',
      hasKey: true
    }
    const voice: Voice = { id: 'vg', name: 'Kore', providerId: p.id, voiceId: 'Kore', speed: 1 }
    const speech = await speak(p, 'g-key', voice, '你好世界')
    expect(speech.raw).toEqual({ format: 's16le', rate: 24000, channels: 1 })

    const dir = await mkdtemp(join(tmpdir(), 'vn-gemini-pcm-'))
    try {
      const wav = join(dir, 'out.wav')
      const duration = await normalize(ffmpeg, speech.audio, wav, undefined, speech.raw)
      expect(duration).toBeCloseTo(0.25, 2)

      const customRate = await speak(p, 'g-key', voice, 'CUSTOM_RATE')
      expect(customRate.raw).toEqual({ format: 's16le', rate: 16000, channels: 2 })
      const wav2 = join(dir, 'out2.wav')
      const duration2 = await normalize(ffmpeg, customRate.audio, wav2, undefined, customRate.raw)
      expect(duration2).toBeCloseTo(0.2, 2)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('Ollama 本地 LLM 使用 /api/chat 且无鉴权头', async () => {
    const p: Provider = { ...newProvider('llm', 'ollama'), url: baseUrl, model: 'qwen2.5:7b' }
    const out = await chat(p, '', 'sys', '测试')
    expect(out).toBe('ollama:qwen2.5:7b:false:测试')
    expect(lastRequest?.url).toBe('/api/chat')
    expect(lastRequest?.headers.authorization).toBeUndefined()
  })

  it('GPT-SoVITS 本地 TTS 无需模型 ID，支持参考音频路径与语言参数', async () => {
    const p: Provider = {
      ...newProvider('tts', 'gptsovits'),
      url: baseUrl,
      model: '',
      refText: '参考台词',
      refLang: 'ja',
      textLang: 'zh'
    }
    expect(() => validateProvider(p)).not.toThrow()
    const voice: Voice = { id: 'vs', name: '林', providerId: p.id, voiceId: '/data/ref/lin.wav', speed: 1.15 }
    const speech = await speak(p, '', voice, '晚上好')
    expect(lastRequest?.url).toBe('/tts')
    expect(lastRequest?.headers.authorization).toBeUndefined()
    const sent = JSON.parse(speech.audio.toString('utf8'))
    expect(sent).toMatchObject({
      text: '晚上好',
      text_lang: 'zh',
      ref_audio_path: '/data/ref/lin.wav',
      prompt_lang: 'ja',
      prompt_text: '参考台词',
      media_type: 'wav',
      speed_factor: 1.15,
      streaming_mode: false
    })
  })

  it('自定义 HTTP 支持表单编码与原始 PCM 采样率（含校验拒绝嵌套对象）', async () => {
    const badForm: Provider = {
      ...newProvider('tts', 'custom'),
      url: `${baseUrl}/custom/form-tts`,
      encoding: 'form',
      body: '{"nested":{"a":1}}'
    }
    expect(() => validateProvider(badForm)).toThrow('表单编码')

    const formTts: Provider = {
      ...newProvider('tts', 'custom'),
      url: `${baseUrl}/custom/form-tts`,
      headers: '{}',
      body: '{"text":"$text","speaker":"$voice","speed":"$speed"}',
      encoding: 'form',
      rawRate: 16000,
      response: 'binary',
      path: ''
    }
    const voice: Voice = { id: 'vf', name: '表单', providerId: formTts.id, voiceId: 'spk1', speed: 1.25 }
    const speech = await speak(formTts, '', voice, '你好 & 世界')
    expect(lastRequest?.headers['content-type']).toBe('application/x-www-form-urlencoded')
    const params = new URLSearchParams(lastRequest?.body)
    expect(params.get('text')).toBe('你好 & 世界')
    expect(params.get('speaker')).toBe('spk1')
    expect(params.get('speed')).toBe('1.25')
    expect(speech.raw).toEqual({ format: 's16le', rate: 16000, channels: 1 })

    const b64Raw: Provider = {
      ...formTts,
      url: `${baseUrl}/custom/raw-b64`,
      encoding: 'json',
      response: 'base64',
      path: 'audio'
    }
    const b64Speech = await speak(b64Raw, '', voice, '原始流')
    expect(b64Speech.raw).toEqual({ format: 's16le', rate: 16000, channels: 1 })

    const dir = await mkdtemp(join(tmpdir(), 'vn-raw-form-'))
    try {
      const duration = await normalize(ffmpeg, speech.audio, join(dir, 'form.wav'), undefined, speech.raw)
      expect(duration).toBeCloseTo(0.2, 2)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('modelsEndpoint 与 listModels 支持翻页与过滤，Studio.models() 在模型 ID 为空时可用', async () => {
    expect(() => modelsEndpoint({ ...newProvider('llm', 'custom'), url: baseUrl })).toThrow('不支持获取模型列表')
    expect(() => modelsEndpoint({ ...newProvider('tts', 'gptsovits'), url: baseUrl })).toThrow('不支持获取模型列表')

    const openai = { ...newProvider('llm', 'openai'), url: `${baseUrl}/openai/v1/chat/completions`, model: '' }
    expect((await listModels(openai, 'sk-o')).map(m => m.id)).toEqual(['deepseek-chat', 'gpt-4o-mini'])

    const anthropic = { ...newProvider('llm', 'anthropic'), url: `${baseUrl}/v1/messages`, model: '' }
    expect(await listModels(anthropic, 'sk-a')).toEqual([
      { id: 'claude-a', name: 'Claude A' },
      { id: 'claude-b', name: 'Claude B' }
    ])

    const gemini = { ...newProvider('llm', 'gemini'), url: `${baseUrl}/v1beta`, model: '' }
    expect(await listModels(gemini, 'g-key')).toEqual([
      { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash' },
      { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro' }
    ])

    const ollama = { ...newProvider('llm', 'ollama'), url: baseUrl, model: '' }
    expect((await listModels(ollama, '')).map(m => m.id)).toEqual(['llama3.2:3b', 'qwen2.5:7b'])

    // 回归测试：Studio.models() 在 Gemini / Ollama 默认空 model 下可直接调用
    const dir = await mkdtemp(join(tmpdir(), 'vn-studio-models-'))
    const cipher: Cipher = { encryptString: s => Buffer.from(s, 'utf8'), decryptString: b => b.toString('utf8') }
    const db = new Library(dir, cipher)
    try {
      const studio = new Studio(db, ffmpeg, () => {})
      const gList = await studio.models({ provider: gemini, key: 'g-key' })
      expect(gList.map(m => m.id)).toEqual(['gemini-2.5-flash', 'gemini-2.5-pro'])
      const oList = await studio.models({ provider: ollama })
      expect(oList.map(m => m.id)).toEqual(['llama3.2:3b', 'qwen2.5:7b'])
    } finally {
      db.close()
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('withMode 切换接入方式清理专属参数，且使音频缓存指纹失效', () => {
    const voice: Voice = { id: 'v1', name: 'v', providerId: 'p1', voiceId: 'ref.wav', speed: 1 }
    const sovits: Provider = {
      ...newProvider('tts', 'gptsovits'),
      id: 'p1',
      name: '我的配音',
      hasKey: true,
      tagLibrary: '[轻笑] 笑着说',
      refText: '你好',
      refLang: 'zh',
      textLang: 'zh'
    }
    const fp1 = fingerprint(sovits, voice, '台词')
    expect(fingerprint({ ...sovits, refText: '改了参考文本' }, voice, '台词')).not.toBe(fp1)
    expect(fingerprint({ ...sovits, textLang: 'en' }, voice, '台词')).not.toBe(fp1)

    const switched = withMode(sovits, 'openai')
    expect(switched.name).toBe('我的配音')
    expect(switched.hasKey).toBe(true)
    expect(switched.tagLibrary).toBe('[轻笑] 笑着说')
    expect(switched.refText).toBeUndefined()
    expect(switched.refLang).toBeUndefined()
    expect(switched.textLang).toBeUndefined()
    expect(switched.encoding).toBeUndefined()
    expect(switched.rawRate).toBeUndefined()
    expect(fingerprint(switched, voice, '台词')).not.toBe(fp1)

    const custom = withMode(switched, 'custom')
    const fpCustom = fingerprint(custom, voice, '台词')
    expect(fingerprint({ ...custom, encoding: 'form' }, voice, '台词')).not.toBe(fpCustom)
    expect(fingerprint({ ...custom, rawRate: 24000 }, voice, '台词')).not.toBe(fpCustom)
  })
})
