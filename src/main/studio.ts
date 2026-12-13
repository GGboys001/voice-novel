import { randomUUID } from 'node:crypto'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { Book, CatalogRequest, Command, Job, Provider, Settings, SettingsChange, State, Voice } from '../shared/types'
import { modelsEndpoint, validateProvider } from '../shared/providers'
import { scopeLines } from '../shared/audio'
import { demoBook, editLine, makeBook, mergeRole, setRole } from './novel/project'
import { normalize } from './audio/synthesize'
import { invalidate, Queue, type Output } from './audio/queue'
import { chat, listModels, speak } from './providers'
import { Library } from './db'

export class Studio {
  book: Book
  settings: Settings
  queue: Queue
  constructor(readonly db: Library, readonly ffmpeg: string, emit: (job: Job) => void) {
    this.settings = db.settings()
    const saved = db.load()
    this.book = saved?.book ?? demoBook()
    this.queue = new Queue(db,ffmpeg,emit,saved?.job ?? null)
    this.sync()
  }
  private sync() {
    invalidate(this.book,this.settings,this.db.cache)
    this.db.save(this.book,this.queue.job)
  }
  state(): State { return {book:this.book, settings:this.settings, books:this.db.list(), job:this.queue.job} }
  private getKey(p: Provider, key?: string) {
    if (key !== undefined) return key
    const saved = this.settings.providers.find(old => old.id === p.id)
    if (!saved?.hasKey) return ''
    if (new URL(saved.url).origin !== new URL(p.url).origin) throw new Error('服务地址已变更，请重新输入密钥，或清空旧密钥。')
    return this.db.secret(p.id)
  }
  private saveSettings(cmd: SettingsChange) {
    const s = structuredClone(this.settings)
    let id: string | undefined, key: string | undefined
    switch (cmd.type) {
      case 'provider': {
        const p = {...cmd.provider}
        validateProvider(p)
        p.hasKey = !!this.getKey(p,cmd.key)
        id = p.id; key = cmd.key
        const old = s.providers.find(item => item.id === p.id)
        if (old && p.kind !== old.kind) throw new Error('不能切换已保存的模型类型。')
        if (old) Object.assign(old,p)
        else s.providers.push(p)
        if (p.kind === 'llm' && !s.llmId) s.llmId = p.id
        break
      }
      case 'selectLLM': {
        if (!s.providers.some(p => p.kind === 'llm' && p.id === cmd.id)) throw new Error('请选择可用的 LLM。')
        s.llmId = cmd.id; break
      }
      case 'removeProvider': {
        if (s.voices.some(v => v.providerId === cmd.id)) throw new Error('请先修改或移除该服务关联的音色。')
        s.providers = s.providers.filter(p => p.id !== cmd.id)
        if (cmd.id === s.llmId) s.llmId = s.providers.find(p => p.kind === 'llm')?.id ?? ''
        id = cmd.id; key = ''; break
      }
      case 'voice': {
        if (!s.providers.some(p => p.kind === 'tts' && p.id === cmd.voice.providerId)) throw new Error('请选择可用的 TTS 服务。')
        const old = s.voices.find(v => v.id === cmd.voice.id)
        if (old) Object.assign(old,cmd.voice)
        else s.voices.push(cmd.voice)
        break
      }
      case 'removeVoice': s.voices = s.voices.filter(v => v.id !== cmd.id); break
    }
    this.db.saveSettings(s,id,key)
    this.settings = s
    this.sync()
  }
  async dispatch(cmd: Command, outputs?: Output[]) {
    if (cmd.type === 'pause' || cmd.type === 'resume' || cmd.type === 'cancel' || cmd.type === 'dismiss') {
      await this.queue.control(this.book,cmd.type)
      return this.state()
    }
    if (this.queue.busy && cmd.type !== 'chapter') throw new Error('请等待当前任务完成或先停止任务。')
    const book = this.book
    switch (cmd.type) {
      case 'create':
        this.book = makeBook(cmd.title,cmd.text); this.queue.job = null; this.sync(); break
      case 'open': {
        const saved = this.db.load(cmd.id)!
        this.book = saved.book; this.queue.job = saved.job; this.sync(); break
      }
      case 'chapter':
        if (!book.chapters.some(ch => ch.id === cmd.id)) throw new Error('章节不存在。')
        book.chapterId = cmd.id; this.db.save(book,this.queue.job,[]); break
      case 'role':
        if (cmd.role.voiceId && !this.settings.voices.some(v => v.id === cmd.role.voiceId)) throw new Error('音色不存在。')
        setRole(book,cmd.role); this.sync(); break
      case 'mergeRole':
        mergeRole(book,cmd.from,cmd.into); this.sync(); break
      case 'line': {
        const chapter = editLine(book,cmd)
        invalidate(book,this.settings,this.db.cache,[chapter])
        this.db.save(book,this.queue.job,[chapter]); break
      }
      case 'export':
        if (!outputs?.length || outputs.some(o => !o.lines.length || o.lines.some(l => !l.audio))) throw new Error('请先完成所有片段的配音。')
        this.queue.start(book,this.settings,'export',cmd.scope,outputs); break
      case 'analyze': case 'direct': case 'synthesize':
        this.queue.start(book,this.settings,cmd.type,cmd.scope); break
      default: this.saveSettings(cmd as SettingsChange)
    }
    return this.state()
  }
  async audio(id: string) {
    const line = scopeLines(this.book,{segmentId:id})[0]
    if (!line?.audio) throw new Error('该句还没有生成音频。')
    try { return {mime:'audio/wav', bytes:await readFile(join(this.db.cache,line.audio + '.wav'))} }
    catch { delete line.audio; this.sync(); throw new Error('音频缓存不存在，请重新生成。') }
  }
  async test(provider: Provider, key: string | undefined, voiceId: string) {
    validateProvider(provider)
    const secret = this.getKey(provider,key)
    if (provider.kind === 'llm') {
      const result = await chat(provider,secret,'只回复 OK。','测试连接',undefined)
      if (!result.trim()) throw new Error('模型未返回文本。')
      return '连接成功，已收到模型回复。'
    }
    if (!voiceId.trim()) throw new Error(provider.mode === 'gptsovits' ? '请填写测试用参考音频路径。' : '请填写测试用音色 ID。')
    return this.sample(provider,secret,{id:'test',voiceId,name:'测试',speed:1,providerId:provider.id},'你好，这是一段音色测试。')
  }
  async preview(voice: Voice,text: string) {
    const provider = this.settings.providers.find(p => p.id === voice.providerId && p.kind === 'tts')
    if (!provider) throw new Error('找不到音色使用的 TTS 服务。')
    return this.sample(provider,this.getKey(provider),voice,text)
  }
  private async sample(provider: Provider,key: string,voice: Voice,text: string) {
    const file = join(this.db.cache,randomUUID()+'.wav')
    try {
      const speech = await speak(provider,key,voice,text)
      await normalize(this.ffmpeg,speech.audio,file,undefined,speech.raw)
      return {mime: 'audio/wav', bytes: await readFile(file)}
    } finally { await rm(file,{force:true}) }
  }
  /** 向服务查询可用模型列表；地址、鉴权与请求配置沿用该模型配置。 */
  async models(request: CatalogRequest) {
    modelsEndpoint(request.provider)
    return listModels(request.provider,this.getKey(request.provider,request.key))
  }
}
