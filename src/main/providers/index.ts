import { modelsEndpoint, providerConfig, type Resolved } from '../../shared/providers'
import { checkDirection } from '../../shared/direction'
import type { CatalogItem, Direction, Provider, Voice } from '../../shared/types'

const maxText = 2 * 1024 * 1024
const maxAudio = 32 * 1024 * 1024
const maxBase64 = 4 * Math.ceil(maxAudio / 3) + 64 * 1024
const maxModels = 500

// 只将本地生成的错误传回界面，不回显远端错误体、请求参数或 fetch 的异常详情。
class ServiceError extends Error {
  constructor(message: string, readonly kind?: 'retryable' | 'configuration') { super(message) }
}

export const isRetryableChatError = (error: unknown) => error instanceof ServiceError && error.kind === 'retryable'
export const isChatConfigurationError = (error: unknown): error is Error => error instanceof ServiceError && error.kind === 'configuration'

const missingModelText = (message = '语言模型未返回文本。') => new ServiceError(message, 'retryable')

export type Raw = Resolved['raw']
/** 语音合成的结果：音频字节，以及无文件头 PCM 时的解释参数 */
export interface Speech { audio: Buffer; raw?: Raw }

async function readBytes(response: Response, limit: number): Promise<Buffer> {
  const tooLarge = '模型响应超过大小限制。'
  if (!response.ok || Number(response.headers.get('content-length')) > limit) {
    void response.body?.cancel().catch(() => {})
    if (!response.ok) {
      const status = response.status
      const hint = status === 401 || status === 403 ? '，请检查 API Key'
        : status === 404 ? '，请检查接口地址和模型 ID'
        : status === 429 ? '，请求过于频繁或额度不足'
        : status === 400 || status === 422 ? '，请检查模型 ID、音色和请求参数'
        : ''
      const kind = status === 408 || status === 429 || status >= 500 ? 'retryable'
        : [401, 402, 403, 404, 405, 410].includes(status) ? 'configuration' : undefined
      throw new ServiceError(`模型服务请求失败（HTTP ${status}${hint}）。`, kind)
    }
    throw new ServiceError(tooLarge)
  }
  if (!response.body) throw new ServiceError('模型返回了空响应。', 'retryable')
  const chunks: Uint8Array[] = []
  let size = 0
  // 同时限制解压后和分块传输的实际字节数，提前退出会取消流。
  for await (const chunk of response.body) {
    size += chunk.byteLength
    if (size > limit) throw new ServiceError(tooLarge)
    chunks.push(chunk)
  }
  if (!size) throw new ServiceError('模型返回了空响应。', 'retryable')
  return Buffer.concat(chunks, size)
}

function parseJson(data: Buffer): unknown {
  try { return JSON.parse(data.toString('utf8')) }
  catch { throw new ServiceError('模型响应不是有效的 JSON。', 'retryable') }
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {}
}

function at(value: unknown, key: string): unknown {
  if (!value || typeof value !== 'object' || !Object.hasOwn(value, key)) {
    throw new ServiceError('找不到指定的响应字段，请检查路径。', 'configuration')
  }
  return (value as Record<string, unknown>)[key]
}

function text(value: unknown, message = '响应字段应为非空字符串。'): string {
  if (typeof value !== 'string' || !value.trim()) throw missingModelText(message)
  return value
}

function readField(data: Buffer, path: string[]): string {
  let value: unknown = path.length ? parseJson(data) : data.toString('utf8')
  for (const key of path) value = at(value, key)
  return text(value)
}

function decodeAudio(value: string): Buffer {
  const data = value.trim().replace(/^data:[^,]*;base64,/i, '').replace(/\s+/g, '')
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data) || data.length % 4 === 1 || (data.endsWith('=') && data.length % 4)) {
    throw new ServiceError('音频不是有效的 Base64。')
  }
  const audio = Buffer.from(data, 'base64')
  if (audio.length > maxAudio) throw new ServiceError('音频超过大小限制。')
  return audio
}

const truncated = '模型输出达到长度上限被截断，请缩短输入或更换模型。'
const refused = '模型拒绝回答该请求，请检查文本内容。'

function fromOpenAI(data: Buffer): string {
  const choices = record(parseJson(data)).choices
  if (!Array.isArray(choices) || !choices.length) throw missingModelText('语言模型未返回结果。')
  const choice = record(choices[0])
  if (choice.finish_reason === 'length') throw new ServiceError(truncated)
  const message = record(choice.message)
  if (message.content === null) throw new ServiceError(refused)
  return text(message.content, '语言模型未返回文本。')
}

function fromAnthropic(data: Buffer): string {
  const json = record(parseJson(data))
  if (json.stop_reason === 'max_tokens' || json.stop_reason === 'model_context_window_exceeded') {
    throw new ServiceError(truncated)
  }
  if (json.stop_reason === 'refusal') throw new ServiceError(refused)
  if (!Array.isArray(json.content)) throw missingModelText('语言模型未返回结果。')
  const out = json.content
    .map(block => record(block))
    .filter(block => block.type === 'text' && typeof block.text === 'string')
    .map(block => block.text as string)
    .join('')
  if (!out.trim()) throw missingModelText()
  return out
}

function fromOllama(data: Buffer): string {
  const json = record(parseJson(data))
  return text(record(json.message).content, '语言模型未返回文本。')
}

function candidateParts(data: Buffer): Array<Record<string, unknown>> {
  const json = record(parseJson(data))
  if (record(json.promptFeedback).blockReason) throw new ServiceError(refused)
  const candidates = json.candidates
  if (!Array.isArray(candidates) || !candidates.length) throw missingModelText('语言模型未返回结果。')
  const candidate = record(candidates[0])
  const finish = candidate.finishReason
  if (typeof finish === 'string' && finish !== 'STOP') {
    if (finish === 'MAX_TOKENS') throw new ServiceError(truncated)
    // 只回显固定枚举形式的标识，不透传远端任意文本。
    throw new ServiceError(/^[A-Z_]{1,40}$/.test(finish) ? `模型未完成生成（${finish}）。` : '模型未完成生成。')
  }
  const parts = record(candidate.content).parts
  if (!Array.isArray(parts)) throw new ServiceError('语言模型未返回内容。')
  return parts.map(part => record(part))
}

function fromGemini(data: Buffer): string {
  const out = candidateParts(data)
    .filter(part => typeof part.text === 'string' && part.thought !== true)
    .map(part => part.text as string)
    .join('')
  if (!out.trim()) throw missingModelText()
  return out
}

function fromGeminiAudio(data: Buffer, fallback: Raw): Speech {
  const part = candidateParts(data).find(item => typeof record(item.inlineData).data === 'string')
  if (!part) throw new ServiceError('语音模型未返回音频。')
  const blob = record(part.inlineData)
  const audio = decodeAudio(blob.data as string)
  const mime = typeof blob.mimeType === 'string' ? blob.mimeType : ''
  // 带容器的音频交给 FFmpeg 自动识别；只有声明为 PCM 或未声明类型时才按原始采样解释。
  if (mime && !/l16|pcm|s16/i.test(mime)) return { audio }
  const rate = Number(/rate=(\d+)/i.exec(mime)?.[1])
  const channels = Number(/channels=(\d+)/i.exec(mime)?.[1])
  // 以服务端声明的采样率为准；声明缺失或不合理时退回预设值。
  const raw: Raw = Number.isInteger(rate) && rate >= 8000 && rate <= 192000
    ? { format: 's16le', rate, channels: Number.isInteger(channels) && channels >= 1 && channels <= 8 ? channels : 1 }
    : fallback
  return { audio, raw }
}

type ChatInput = { system: string; prompt: string }
type SpeechInput = { voice: Voice; text: string; direction?: Direction }

const tokens = /\$(?:model|key|text|voice|speed|system|prompt|raw|marked|tone|emotion|paralanguage)\b/g

function authHeaders(source: Record<string, string>, key: string, expand: (s: string) => string) {
  const headers = new Headers()
  for (const [name, value] of Object.entries(source)) {
    // 未填写密钥时，含 $key 的请求头整条省略，便于接入本机无鉴权服务。
    if (!key && value.includes('$key')) continue
    headers.set(name, expand(value))
  }
  return headers
}

async function request(p: Provider, key: string, input: ChatInput | SpeechInput, signal?: AbortSignal) {
  signal?.throwIfAborted()
  let config: Resolved
  try { config = providerConfig(p) }
  catch (e) {
    throw new ServiceError(e instanceof Error ? e.message : '模型配置无效。', 'configuration')
  }
  const timeout = AbortSignal.timeout(Math.ceil(p.timeout * 1000))
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
  const raw = 'text' in input ? input.text : ''
  const d = 'text' in input ? input.direction : undefined
  const vars: Record<string, string | number> = {
    $key: key, $model: config.model,
    $system: 'system' in input ? input.system : '', $prompt: 'prompt' in input ? input.prompt : '',
    $text: p.tagMode === 'fields' ? raw : d?.marked ?? raw, $raw: raw, $marked: d?.marked ?? raw,
    $tone: d?.tone ?? '', $emotion: d?.emotion ?? '', $paralanguage: d?.paralanguage ?? '',
    $voice: 'voice' in input ? input.voice.voiceId : '',
    $speed: 'voice' in input ? input.voice.speed : 1
  }
  const expand = (s: string) => s.replace(tokens, token => String(vars[token]))
  const options = { signal: combined, redirect: 'error', credentials: 'omit' } as const
  try {
    combined.throwIfAborted()
    let headers: Headers
    try { headers = authHeaders(config.headers, key, expand) }
    catch { throw new ServiceError('模型请求头无效，请检查配置。', 'configuration') }
    let body: string
    if (config.encoding === 'form') {
      headers.set('Content-Type', 'application/x-www-form-urlencoded')
      const form = new URLSearchParams()
      for (const [name, value] of Object.entries(config.body as Record<string, unknown>)) {
        if (value === null || value === undefined) continue
        form.set(name, String(value === '$speed' ? vars.$speed : typeof value === 'string' ? expand(value) : value))
      }
      body = form.toString()
    } else {
      headers.set('Content-Type', 'application/json')
      // 仅替换已解析 JSON 中的字符串值，输入中的引号、换行和占位符不会二次展开。
      body = JSON.stringify(config.body, (_, value) => {
        if (value === '$speed') return vars.$speed
        return typeof value === 'string' ? expand(value) : value
      })
    }
    const result = await fetch(config.url.href, { ...options, method: 'POST', headers, body })
    const shape = config.shape
    if (shape.type === 'binary') return { audio: await readBytes(result, maxAudio), raw: config.raw }
    const limit = shape.type === 'base64' || (shape.type === 'gemini' && shape.audio) ? maxBase64 : maxText
    const data = await readBytes(result, limit)
    switch (shape.type) {
      case 'text': return { text: text(data.toString('utf8')) }
      case 'field': return { text: readField(data, shape.path) }
      case 'openai': return { text: fromOpenAI(data) }
      case 'anthropic': return { text: fromAnthropic(data) }
      case 'ollama': return { text: fromOllama(data) }
      case 'gemini':
        return shape.audio ? fromGeminiAudio(data, config.raw) : { text: fromGemini(data) }
      case 'base64': return { audio: decodeAudio(readField(data, shape.path)), raw: config.raw }
      default: {
        const value = readField(data, shape.path)
        if (!URL.canParse(value)) throw new ServiceError('音频 URL 无效。')
        const url = new URL(value)
        if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw new ServiceError('音频 URL 无效。')
        // 可能是另一家存储服务：不转发模型的任何请求头，也不重新开始计时。
        const audio = await fetch(url.href, { ...options, method: 'GET' })
        return { audio: await readBytes(audio, maxAudio), raw: config.raw }
      }
    }
  } catch (error) {
    if (signal?.aborted) throw new DOMException('请求已取消。', 'AbortError')
    if (timeout.aborted) throw new ServiceError('模型请求超时。', 'retryable')
    if (error instanceof ServiceError) throw error
    throw new ServiceError('模型请求失败，请检查服务地址、请求头和网络连接。', 'retryable')
  }
}

export async function chat(p: Provider, key: string, system: string, prompt: string, signal?: AbortSignal): Promise<string> {
  if (p.kind !== 'llm') throw new Error('请选择语言模型。')
  const result = await request(p, key, { system, prompt }, signal)
  if (!('text' in result)) throw missingModelText()
  return result.text
}

export async function speak(p: Provider, key: string, voice: Voice, text: string, signal?: AbortSignal, direction?: Direction): Promise<Speech> {
  if (p.kind !== 'tts') throw new Error('请选择语音模型。')
  if (!voice.voiceId.trim() || !Number.isFinite(voice.speed) || voice.speed <= 0 || !text.trim()) {
    throw new Error('请检查音色 ID、语速和待合成的文本。')
  }
  if (direction) checkDirection(p, text, direction)
  const result = await request(p, key, { voice, text, direction }, signal)
  if (!('audio' in result)) throw new ServiceError('语音模型未返回音频。')
  // 服务端可能返回带 RIFF 头的 WAV，此时按容器自动识别。
  const raw = result.audio.subarray(0, 4).toString('latin1') === 'RIFF' ? undefined : result.raw
  return { audio: result.audio, raw }
}

/** 向服务查询可用模型。列表来自服务返回，不做本地猜测。 */
export async function listModels(p: Provider, key: string, signal?: AbortSignal): Promise<CatalogItem[]> {
  const { url, headers: auth } = modelsEndpoint(p)
  const timeout = AbortSignal.timeout(Math.ceil(p.timeout * 1000))
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
  const expand = (s: string) => s.replace(tokens, token => token === '$key' ? key : '')
  const options = { signal: combined, redirect: 'error', credentials: 'omit' } as const
  const seen = new Map<string, string>()
  let cursor = ''
  try {
    for (let page = 0; page < 10 && seen.size < maxModels; page++) {
      combined.throwIfAborted()
      const target = new URL(url.href)
      if (p.mode === 'anthropic') {
        target.searchParams.set('limit', '100')
        if (cursor) target.searchParams.set('after_id', cursor)
      } else if (p.mode === 'gemini') {
        target.searchParams.set('pageSize', '100')
        if (cursor) target.searchParams.set('pageToken', cursor)
      }
      const response = await fetch(target.href, { ...options, method: 'GET', headers: authHeaders(auth, key, expand) })
      const json = record(parseJson(await readBytes(response, maxText)))
      if (p.mode === 'ollama') {
        for (const item of Array.isArray(json.models) ? json.models : []) {
          const name = text(record(item).name, '模型列表格式不正确。')
          seen.set(name, name)
        }
        break
      }
      if (p.mode === 'gemini') {
        const models = Array.isArray(json.models) ? json.models : []
        for (const item of models) {
          const info = record(item)
          const methods = Array.isArray(info.supportedGenerationMethods) ? info.supportedGenerationMethods : []
          const id = text(info.name, '模型列表格式不正确。').replace(/^models\//, '')
          if (methods.includes('generateContent') && !seen.has(id)) seen.set(id, typeof info.displayName === 'string' ? info.displayName : id)
        }
        const next = typeof json.nextPageToken === 'string' ? json.nextPageToken : ''
        if (!next || !models.length) break
        cursor = next
        continue
      }
      // OpenAI 兼容与 Anthropic 共用 data 数组；前者不分页，后者按 after_id 翻页。
      const list = Array.isArray(json.data) ? json.data : []
      for (const item of list) {
        const info = record(item)
        const id = text(info.id, '模型列表格式不正确。')
        if (!seen.has(id)) seen.set(id, typeof info.display_name === 'string' ? info.display_name : id)
      }
      if (p.mode !== 'anthropic' || json.has_more !== true || !list.length) break
      const last = text(record(list[list.length - 1]).id, '模型列表格式不正确。')
      if (last === cursor) break
      cursor = last
    }
  } catch (error) {
    if (signal?.aborted) throw new DOMException('请求已取消。', 'AbortError')
    if (timeout.aborted) throw new ServiceError('模型请求超时。')
    if (error instanceof ServiceError) throw error
    throw new ServiceError('模型请求失败，请检查服务地址、请求头和网络连接。')
  }
  if (!seen.size) throw new ServiceError('服务没有返回任何模型。')
  return [...seen].map(([id, name]) => ({ id, name })).sort((a, b) => a.id.localeCompare(b.id))
}
