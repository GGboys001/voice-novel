import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { chat, speak } from '../src/main/providers'
import { newProvider, validateProvider } from '../src/shared/providers'
import type { Provider, Voice } from '../src/shared/types'

let baseUrl = ''
let server: ReturnType<typeof createServer>
let lastRequest: {
  url: string
  headers: IncomingMessage['headers']
  body: string
} | null = null

beforeAll(async () => {
  server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(Buffer.from(chunk))
    const body = Buffer.concat(chunks).toString('utf8')
    lastRequest = { url: req.url ?? '', headers: req.headers, body }

    if (req.url === '/v1/chat/completions') {
      const parsed = JSON.parse(body)
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify(parsed.messages) } }]
        })
      )
      return
    }

    if (req.url === '/custom/llm') {
      const parsed = JSON.parse(body)
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ result: { answer: `${parsed.sys}|${parsed.usr}|${parsed.model}` } }))
      return
    }

    if (req.url === '/v1/audio/speech') {
      res.writeHead(200, { 'Content-Type': 'audio/wav' })
      res.end(Buffer.from('MOCK_WAV_BINARY'))
      return
    }

    if (req.url === '/custom/tts-base64') {
      const b64 = Buffer.from('MOCK_B64_AUDIO').toString('base64')
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ data: { audio: `data:audio/wav;base64,${b64}` } }))
      return
    }

    if (req.url === '/custom/tts-url') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ data: { url: `${baseUrl}/audio-file.wav` } }))
      return
    }

    if (req.url === '/audio-file.wav') {
      if (req.headers.authorization) {
        res.writeHead(400)
        res.end('leaked auth header')
        return
      }
      res.writeHead(200, { 'Content-Type': 'audio/wav' })
      res.end(Buffer.from('MOCK_URL_AUDIO'))
      return
    }

    if (req.url === '/error-secret') {
      res.writeHead(500, { 'Content-Type': 'text/plain' })
      res.end('SECRET_SHOULD_NOT_LEAK_sk-12345')
      return
    }

    if (req.url === '/bad-base64') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ data: { audio: '%%%not-base64%%%' } }))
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

describe('模型配置校验与调用', () => {
  it('校验 OpenAI 与自定义模板配置，拒绝非法地址和无效 JSON', () => {
    const p = newProvider('llm')
    p.url = 'ftp://example.com'
    expect(() => validateProvider(p)).toThrow()

    p.url = 'https://api.example.com/v1'
    p.model = 'gpt-4o-mini'
    expect(() => validateProvider(p)).not.toThrow()

    const custom: Provider = {
      ...p,
      mode: 'custom',
      url: 'https://api.example.com/custom',
      headers: '{bad json',
      body: '{"prompt":"$prompt"}',
      response: 'text',
      path: 'result.text'
    }
    expect(() => validateProvider(custom)).toThrow()
  })

  it('OpenAI 预设调用正确拼接路径并安全转义引号、换行和伪占位符', async () => {
    const llm: Provider = {
      ...newProvider('llm'),
      url: `${baseUrl}/v1`,
      model: 'mock-llm',
      hasKey: true
    }
    const trickyPrompt = '她说：“不要展开 $key 和 $model。”\n第二行 \\ 转义'
    const reply = await chat(llm, 'sk-secret-key', '系统提示', trickyPrompt)
    const messages = JSON.parse(reply) as Array<{ role: string; content: string }>
    expect(messages[1].content).toBe(trickyPrompt)
    expect(lastRequest?.url).toBe('/v1/chat/completions')
    expect(lastRequest?.headers.authorization).toBe('Bearer sk-secret-key')
  })

  it('自定义 LLM 模板支持 JSON 字段路径提取且不二次展开变量', async () => {
    const llm: Provider = {
      ...newProvider('llm'),
      mode: 'custom',
      url: `${baseUrl}/custom/llm`,
      model: 'm1',
      headers: '{"X-Token":"$key"}',
      body: '{"model":"$model","sys":"$system","usr":"$prompt"}',
      response: 'text',
      path: 'result.answer',
      hasKey: false
    }
    const out = await chat(llm, '', 'S1', '含 $key 的文本')
    expect(out).toBe('S1|含 $key 的文本|m1')
    expect(lastRequest?.headers['x-token']).toBeUndefined()
  })

  it('TTS 支持 binary、base64 和 url 三种响应，下载音频 URL 不转发鉴权头', async () => {
    const voice: Voice = { id: 'v1', name: '测试', providerId: 'tts1', voiceId: 'alloy', speed: 1.2 }
    const baseTts: Provider = {
      ...newProvider('tts'),
      id: 'tts1',
      url: `${baseUrl}/v1`,
      model: 'tts-1',
      hasKey: true
    }

    const bin = await speak(baseTts, 'sk-tts', voice, '你好')
    expect(bin.audio.toString()).toBe('MOCK_WAV_BINARY')
    expect(bin.raw).toBeUndefined()

    const b64Provider: Provider = {
      ...baseTts,
      mode: 'custom',
      url: `${baseUrl}/custom/tts-base64`,
      headers: '{"Authorization":"Bearer $key"}',
      body: '{"text":"$text","voice":"$voice","speed":"$speed"}',
      response: 'base64',
      path: 'data.audio'
    }
    const b64 = await speak(b64Provider, 'sk-tts', voice, '你好')
    expect(b64.audio.toString()).toBe('MOCK_B64_AUDIO')
    expect(JSON.parse(lastRequest!.body).speed).toBe(1.2)

    const urlProvider: Provider = {
      ...b64Provider,
      url: `${baseUrl}/custom/tts-url`,
      response: 'url',
      path: 'data.url'
    }
    const fetched = await speak(urlProvider, 'sk-tts', voice, '你好')
    expect(fetched.audio.toString()).toBe('MOCK_URL_AUDIO')
  })

  it('远端报错不回显敏感信息，非法 Base64 被拒绝', async () => {
    const llm: Provider = {
      ...newProvider('llm'),
      mode: 'custom',
      url: `${baseUrl}/error-secret`,
      headers: '{}',
      body: '{"p":"$prompt"}',
      response: 'text',
      path: ''
    }
    await expect(chat(llm, 'sk-12345', 'sys', 'hi')).rejects.toThrow('HTTP 500')
    try {
      await chat(llm, 'sk-12345', 'sys', 'hi')
    } catch (e) {
      expect(String(e)).not.toContain('sk-12345')
      expect(String(e)).not.toContain('SECRET_SHOULD_NOT_LEAK')
    }

    const badTts: Provider = {
      ...newProvider('tts'),
      mode: 'custom',
      url: `${baseUrl}/bad-base64`,
      headers: '{}',
      body: '{"t":"$text"}',
      response: 'base64',
      path: 'data.audio'
    }
    const voice: Voice = { id: 'v', name: 'v', providerId: badTts.id, voiceId: 'v', speed: 1 }
    await expect(speak(badTts, '', voice, '你好')).rejects.toThrow('Base64')
  })
})

it('自定义嵌套模板保留文本中的占位符，支持数组下标响应路径', async () => {
  const llm: Provider = {
    ...newProvider('llm'), mode: 'custom', url: baseUrl + '/v1/chat/completions',
    body: JSON.stringify({ messages: [{ content: '$prompt' }, { content: '$system' }] }),
    path: '$.choices[0].message.content'
  }
  const text = '引号"、换行\n与 $key $system'
  expect(JSON.parse(await chat(llm, 'mock-token', '提示', text))).toEqual([
    { content: text }, { content: '提示' }
  ])
})
