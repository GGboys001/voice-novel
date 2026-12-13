import { z } from 'zod'
import { validateLibrary } from './direction'
import { provider } from './schemas'
import type { Kind, Mode, Provider } from './types'

/**
 * 各接入方式的预设。请求体通过占位符取运行时值：
 * LLM：$model $system $prompt；TTS：$model $text $voice $speed。
 * `shape` 描述成功响应的结构，由请求层按它解析，不依赖固定的字段路径。
 */
export const modes = [
  { id: 'openai', name: 'OpenAI 兼容', hint: 'OpenAI、DeepSeek、通义、硅基流动、OneAPI、vLLM、LM Studio 等' },
  { id: 'anthropic', name: 'Anthropic', hint: 'Claude 官方接口及兼容网关' },
  { id: 'gemini', name: 'Google Gemini', hint: 'Gemini 文本与语音合成（generateContent）' },
  { id: 'ollama', name: 'Ollama（本地）', hint: '本机部署的 Ollama，使用 /api/chat 与 /api/tags' },
  { id: 'gptsovits', name: 'GPT-SoVITS（本地）', hint: '本机部署的 GPT-SoVITS v2 接口 /tts，音色为参考音频路径' },
  { id: 'custom', name: '自定义 HTTP', hint: '任意同步 HTTP 接口，自行编写请求模板' }
] as const satisfies ReadonlyArray<{ id: Mode; name: string; hint: string }>

export const defaults = {
  llm: {
    name: '语言模型', model: 'gpt-4o-mini', endpoint: 'chat/completions',
    body: { model: '$model', messages: [
      { role: 'system', content: '$system' }, { role: 'user', content: '$prompt' }
    ] },
    response: 'text', path: 'choices.0.message.content'
  },
  tts: {
    name: '语音模型', model: 'tts-1', endpoint: 'audio/speech',
    body: { model: '$model', input: '$text', voice: '$voice', speed: '$speed' },
    response: 'binary', path: 'data.audio'
  }
} as const

/** Anthropic 官方 SDK 当前发送的版本头取值；自定义模板可以改用其他值。 */
export const anthropicVersion = '2026-10-21'
/** Anthropic 官方 SDK 中存在的模型标识之一，仅作新建配置时的默认值。 */
export const anthropicModel = 'claude-sonnet-4-6'
/** Gemini 语音返回的原始 PCM 采样率（官方示例为 audio/L16; rate=24000）。 */
export const geminiAudioRate = 24000

export type Shape =
  | { type: 'text' }                         // 响应体即纯文本
  | { type: 'field'; path: string[] }        // JSON 中指定路径的字符串
  | { type: 'openai' }                       // choices[0].message.content
  | { type: 'anthropic' }                    // content[] 中 type=text 的块拼接
  | { type: 'gemini'; audio: boolean }       // candidates[0].content.parts
  | { type: 'ollama' }                       // message.content
  | { type: 'binary' }                       // 响应体即音频
  | { type: 'base64'; path: string[] }       // JSON 中的 Base64
  | { type: 'url'; path: string[] }          // JSON 中的音频地址

/** 无文件头的 16 位 PCM 的解释参数 */
export interface RawAudio { format: 's16le'; rate: number; channels: number }

export interface Resolved {
  mode: Mode
  kind: Kind
  url: URL
  model: string
  headers: Record<string, string>
  body: unknown
  encoding: 'json' | 'form'
  shape: Shape
  /** 响应是音频且为无文件头的 16 位 PCM 时，按此参数解释 */
  raw?: RawAudio
}

export interface Preset {
  url?: string
  model?: string
  headers?: Record<string, string>
  body?: unknown
  response?: Provider['response']
  path?: string
}

const bearer = { Authorization: 'Bearer $key' }
const noAuth = {}

function json(value: string, field: string): unknown {
  try { return JSON.parse(value) }
  catch { throw new Error(`${field}必须是有效的 JSON，变量请放在双引号内。`) }
}

const headerSchema = z.record(
  z.string().regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/).refine(k => !/^(host|connection|content-length|transfer-encoding)$/i.test(k)),
  z.string().regex(/^[^\r\n\0]*$/)
)

function fieldPath(path: string): string[] {
  const keys = path.trim().replace(/^\$(?=\.|\[)/, '').replace(/\[(\d+)\]/g, '.$1').replace(/^\./, '').split('.')
  if (keys.some(k => !/^[\p{L}\p{N}_-]+$/u.test(k) || ['__proto__', 'prototype', 'constructor'].includes(k))) {
    throw new Error('响应字段路径无效，请使用 data.audio 或 choices[0].message.content 形式。')
  }
  return keys
}

/** 去掉末尾斜杠；已包含指定结尾时不再追加。 */
function joinPath(url: URL, suffix: string) {
  const base = url.pathname.replace(/\/+$/, '')
  url.pathname = base.endsWith(suffix) ? base : `${base}${suffix}`
}

export function supportsKind(mode: Mode, kind: Kind) {
  if (mode === 'anthropic' || mode === 'ollama') return kind === 'llm'
  if (mode === 'gptsovits') return kind === 'tts'
  return true
}

/** 每种接入方式的默认配置；不支持当前用途的方式返回 undefined。 */
export function presetFor(kind: Kind, mode: Mode): Preset | undefined {
  if (!supportsKind(mode, kind)) return undefined
  if (mode === 'anthropic') {
    return { url: 'https://api.anthropic.com', model: anthropicModel, response: 'text', path: '',
      headers: { 'x-api-key': '$key', 'anthropic-version': anthropicVersion },
      body: { model: '$model', max_tokens: 8192, system: '$system', messages: [{ role: 'user', content: '$prompt' }] } }
  }
  if (mode === 'gemini') {
    if (kind === 'llm') {
      return { url: 'https://generativelanguage.googleapis.com/v1beta', model: '', response: 'text', path: '',
        headers: { 'x-goog-api-key': '$key' },
        body: { systemInstruction: { parts: [{ text: '$system' }] }, contents: [{ role: 'user', parts: [{ text: '$prompt' }] }] } }
    }
    return { url: 'https://generativelanguage.googleapis.com/v1beta', model: '', response: 'base64',
      path: 'candidates.0.content.parts.0.inlineData.data',
      headers: { 'x-goog-api-key': '$key' },
      body: {
        contents: [{ parts: [{ text: '$text' }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: '$voice' } } }
        }
      } }
  }
  if (mode === 'ollama') {
    return { url: 'http://127.0.0.1:11434', model: '', response: 'text', path: 'message.content',
      headers: noAuth,
      body: { model: '$model', messages: [
        { role: 'system', content: '$system' }, { role: 'user', content: '$prompt' }
      ], stream: false } }
  }
  if (mode === 'gptsovits') {
    return { url: 'http://127.0.0.1:9880', model: '', response: 'binary', path: '',
      headers: noAuth,
      body: {
        text: '$text', text_lang: 'zh', ref_audio_path: '$voice', prompt_lang: 'zh', prompt_text: '',
        media_type: 'wav', speed_factor: '$speed', streaming_mode: false
      } }
  }
  // OpenAI 兼容与自定义模板共用同一套通用请求结构，区别只在地址是否自动补全。
  return { url: '', headers: bearer }
}

export function newProvider(kind: Kind, mode: Mode = 'openai'): Provider {
  const { name, model, body, response, path } = defaults[kind]
  const preset = presetFor(kind, mode)
  return {
    id: crypto.randomUUID(), name, kind, mode, url: preset?.url ?? '', model: preset?.model ?? model, timeout: 60,
    headers: JSON.stringify(preset?.headers ?? bearer, null, 2),
    body: JSON.stringify(preset?.body ?? body, null, 2),
    response: preset?.response ?? response, path: preset?.path ?? path, hasKey: false
  }
}

/** 切换接入方式：套用该方式的默认地址、模型和模板；名称、密钥状态和标签库等用户数据保留。 */
export function withMode(p: Provider, mode: Mode): Provider {
  const preset = presetFor(p.kind, mode)
  if (!preset) return p
  const { model, body, response, path } = defaults[p.kind]
  return {
    ...p, mode,
    url: preset.url ?? '',
    model: preset.model ?? model,
    headers: JSON.stringify(preset.headers ?? bearer, null, 2),
    body: JSON.stringify(preset.body ?? body, null, 2),
    response: preset.response ?? response,
    path: preset.path ?? path,
    tagMode: mode === 'custom' ? p.tagMode ?? 'inline' : 'inline',
    encoding: mode === 'custom' ? p.encoding ?? 'json' : undefined,
    rawRate: mode === 'custom' ? p.rawRate : undefined,
    refText: mode === 'gptsovits' ? p.refText : undefined,
    refLang: mode === 'gptsovits' ? p.refLang : undefined,
    textLang: mode === 'gptsovits' ? p.textLang : undefined
  }
}

function rawInput(p: Provider): Pick<Resolved, 'raw'> {
  return p.rawRate ? { raw: { format: 's16le', rate: p.rawRate, channels: 1 } } : {}
}

// 保存和发送请求共用同一份校验；非自定义模式不读取隐藏的自定义模板。
export function providerConfig(input: Provider): Resolved {
  const parsed = provider.safeParse(input)
  if (!parsed.success) throw new Error('请检查模型名称、地址和超时（1–1800 秒）等配置。')
  const p = parsed.data
  if (p.kind === 'tts') validateLibrary(p.tagLibrary ?? '')
  if (!URL.canParse(p.url)) throw new Error('请填写完整的模型服务 URL。')
  const url = new URL(p.url)
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || p.url.includes('$key')) {
    throw new Error('模型地址仅支持 HTTP(S)，鉴权信息请放在请求头中。')
  }
  const model = p.model
  const base = { mode: p.mode, kind: p.kind, url, model, encoding: 'json' } as const
  switch (p.mode) {
    case 'openai': {
      if (!model) throw new Error('请填写模型 ID。')
      const { endpoint, body, response } = defaults[p.kind]
      joinPath(url, '/' + endpoint)
      return { ...base, headers: bearer, body, shape: response === 'text' ? { type: 'openai' } : { type: 'binary' }, ...rawInput(p) }
    }
    case 'anthropic': {
      if (!model) throw new Error('请填写模型 ID。')
      const preset = presetFor('llm', 'anthropic')!
      joinPath(url, '/v1/messages')
      return { ...base, headers: preset.headers!, body: preset.body, shape: { type: 'anthropic' } }
    }
    case 'gemini': {
      if (!model) throw new Error('请填写模型 ID。可点击“获取模型列表”选择。')
      const path = url.pathname.replace(/\/+$/, '')
      const id = model.replace(/^models\//, '')
      if (path.endsWith(':generateContent')) { /* 用户填了完整地址 */ }
      else if (path.endsWith('/models')) url.pathname = `${path}/${id}:generateContent`
      else url.pathname = `${path}/models/${id}:generateContent`
      url.search = ''
      url.hash = ''
      const preset = presetFor(p.kind, 'gemini')!
      if (p.kind === 'llm') return { ...base, headers: preset.headers!, body: preset.body, shape: { type: 'gemini', audio: false } }
      return { ...base, headers: preset.headers!, body: preset.body, shape: { type: 'gemini', audio: true },
        raw: { format: 's16le', rate: geminiAudioRate, channels: 1 } }
    }
    case 'ollama': {
      if (!model) throw new Error('请填写模型 ID。可点击“获取模型列表”选择。')
      const preset = presetFor('llm', 'ollama')!
      joinPath(url, '/api/chat')
      return { ...base, headers: noAuth, body: preset.body, shape: { type: 'ollama' } }
    }
    case 'gptsovits': {
      joinPath(url, '/tts')
      return { ...base, headers: noAuth,
        body: {
          text: '$text', text_lang: p.textLang || 'zh', ref_audio_path: '$voice',
          prompt_lang: p.refLang || 'zh', prompt_text: p.refText ?? '',
          media_type: 'wav', speed_factor: '$speed', streaming_mode: false
        },
        shape: { type: 'binary' } }
    }
  }
  if ((p.kind === 'llm') !== (p.response === 'text')) throw new Error('响应类型和模型用途不匹配。')
  const headers = headerSchema.safeParse(json(p.headers || '{}', '请求头'))
  if (!headers.success) throw new Error('请求头应为由合法字段名和字符串值组成的 JSON 对象。')
  const body = json(p.body, '请求体')
  if (!body || typeof body !== 'object') throw new Error('请求体必须是 JSON 对象或数组。')
  if (p.encoding === 'form' && (Array.isArray(body) || !Object.values(body).every(v => v === null || typeof v !== 'object'))) {
    throw new Error('表单编码要求请求体为 JSON 对象，且各字段为字符串、数字或布尔值。')
  }
  const shape: Shape = p.response === 'text'
    ? (p.path.trim() ? { type: 'field', path: fieldPath(p.path) } : { type: 'text' })
    : p.response === 'binary' ? { type: 'binary' }
    : p.response === 'base64' ? { type: 'base64', path: fieldPath(p.path) }
    : { type: 'url', path: fieldPath(p.path) }
  return { ...base, encoding: p.encoding ?? 'json', headers: headers.data, body, shape, ...rawInput(p) }
}

export function validateProvider(p: Provider): void {
  providerConfig(p)
}

/** 模型列表地址与鉴权头；只依赖接入方式和地址，不要求已填写模型 ID。 */
export function modelsEndpoint(input: Provider): { url: URL; headers: Record<string, string> } {
  const parsed = provider.safeParse(input)
  if (!parsed.success) throw new Error('请检查模型名称、地址和超时（1–1800 秒）等配置。')
  const p = parsed.data
  if (!URL.canParse(p.url)) throw new Error('请填写完整的模型服务 URL。')
  const url = new URL(p.url)
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || p.url.includes('$key')) {
    throw new Error('模型地址仅支持 HTTP(S)，鉴权信息请放在请求头中。')
  }
  url.search = ''
  url.hash = ''
  const base = url.pathname.replace(/\/+$/, '')
  const swap = (suffix: string, replacement: string) => {
    url.pathname = base.endsWith(suffix) ? base.slice(0, -suffix.length) + replacement : base + replacement
  }
  switch (p.mode) {
    case 'openai':
      swap('/' + defaults[p.kind].endpoint, '/models')
      return { url, headers: bearer }
    case 'anthropic':
      swap('/v1/messages', '/v1/models')
      return { url, headers: { 'x-api-key': '$key', 'anthropic-version': anthropicVersion } }
    case 'ollama':
      swap('/api/chat', '/api/tags')
      return { url, headers: noAuth }
    case 'gemini': {
      const at = base.indexOf('/models')
      url.pathname = `${at >= 0 ? base.slice(0, at) : base}/models`
      return { url, headers: { 'x-goog-api-key': '$key' } }
    }
    default:
      throw new Error('该接入方式不支持获取模型列表，请手动填写模型 ID。')
  }
}

export function canListModels(mode: Mode) {
  return mode === 'openai' || mode === 'anthropic' || mode === 'gemini' || mode === 'ollama'
}

export function modeName(mode: Mode) {
  return modes.find(m => m.id === mode)?.name ?? mode
}
