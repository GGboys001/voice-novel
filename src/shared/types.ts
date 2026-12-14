export type Kind = 'llm' | 'tts'
/** 接入方式：OpenAI 兼容、Anthropic、Gemini、Ollama 原生、本地 GPT-SoVITS、自定义模板 */
export type Mode = 'openai' | 'anthropic' | 'gemini' | 'ollama' | 'gptsovits' | 'custom'
export interface Provider {
  id: string
  name: string
  kind: Kind
  mode: Mode
  url: string
  model: string
  timeout: number // 秒
  headers: string
  body: string
  response: 'text' | 'binary' | 'base64' | 'url'
  path: string
  hasKey: boolean
  tagLibrary?: string
  tagMode?: 'inline' | 'fields'
  /** 仅自定义 TTS：响应是无文件头的 16 位 PCM 时填写采样率，否则留空自动识别 */
  rawRate?: number
  /** 仅自定义模式：请求体编码。表单用于只接受表单参数的服务 */
  encoding?: 'json' | 'form'
  /** 仅本地 GPT-SoVITS：参考音频的文本及其语言、待合成文本的语言 */
  refText?: string
  refLang?: string
  textLang?: string
}
export interface Voice { id: string; name: string; providerId: string; voiceId: string; speed: number }
export interface Settings { providers: Provider[]; voices: Voice[]; llmId: string }
export interface Role { id: string; name: string; aliases: string[]; voiceId: string; color: number }
export interface Direction {
  signature: string
  marked: string
  tone: string
  emotion: string
  paralanguage: string
}
export interface Segment {
  direction?: Direction
  id: string
  source: string
  text: string
  roleId: string // 空字符串表示待确认，narrator 表示旁白
  locked: boolean
  audio?: string // 缓存指纹
  duration?: number
  error?: string
}
export interface Chapter { id: string; title: string; segments: Segment[] }
export interface Book { id: string; title: string; chapters: Chapter[]; roles: Role[]; chapterId: string }
export interface BookInfo { id: string; title: string; updated: number; count: number }
export interface ParsedChapter { title: string; text: string }
export interface Label { id: string; speaker: string | null }
export interface Scope { chapterId?: string; segmentId?: string; onlyPending?: boolean; failedOnly?: boolean }
export type AnnotationMode = 'speakers' | 'tags' | 'both'
export interface Job {
  kind: 'annotate' | 'analyze' | 'direct' | 'synthesize' | 'export'
  state: 'running' | 'paused' | 'finished' | 'interrupted'
  scope: Scope
  done: number
  total: number
  failed: number
  pending?: number
  skippedTags?: number
  message: string
}
export interface State { book: Book | null; books: BookInfo[]; settings: Settings; job: Job | null }
export type SettingsChange =
  | { type: 'provider'; provider: Provider; key?: string }
  | { type: 'voice'; voice: Voice }
  | { type: 'selectLLM'; id: string }
  | { type: 'removeProvider' | 'removeVoice'; id: string }
export interface Preview { mime: string; bytes: Uint8Array }
export interface CatalogItem { id: string; name: string }
/** 从已保存或草稿中的模型配置获取可用模型列表 */
export interface CatalogRequest { provider: Provider; key?: string }
export type Command = SettingsChange
  | { type: 'create'; title: string; text: string }
  | { type: 'open' | 'chapter'; id: string }
  | { type: 'removeBook'; id: string }
  | { type: 'removeChapter'; id: string }
  | { type: 'removeSegment'; id: string }
  | { type: 'role'; role: Role }
  | { type: 'mergeRole'; from: string; into: string }
  | { type: 'line'; id: string; roleId: string; text: string; splitAt?: number; mergeNext?: boolean }
  | { type: 'annotate'; mode: AnnotationMode; scope: Scope }
  | { type: 'analyze' | 'direct' | 'synthesize'; scope: Scope }
  | { type: 'pause' | 'resume' | 'cancel' | 'dismiss' }
  | { type: 'export'; scope: Scope; format: 'wav' | 'mp3'; gapMs: number; separate: boolean }
export interface Desktop {
  state(): Promise<State>
  dispatch(command: Command): Promise<State>
  subscribe(cb: (job: Job) => void): () => void
  readText(): Promise<{title: string; text: string} | null>
  parse(text: string): Promise<{title: string; length: number}[]>
  test(provider: Provider, key: string | undefined, voiceId: string): Promise<Preview | string>
  models(request: CatalogRequest): Promise<CatalogItem[]>
  preview(voice: Voice, text: string): Promise<Preview>
  audio(id: string): Promise<Preview>
  reveal(): Promise<void>
}
declare global { interface Window { studio: Desktop } }
