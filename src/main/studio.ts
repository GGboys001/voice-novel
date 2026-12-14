import { randomUUID } from 'node:crypto'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { Book, CatalogRequest, Command, Job, Provider, Settings, SettingsChange, State, Voice } from '../shared/types'
import { modelsEndpoint, validateProvider } from '../shared/providers'
import { scopeLines } from '../shared/audio'
import { demoBook, editLine, makeBook, mergeRole, removeChapter, removeSegment, setRole } from './novel/project'
import { normalize } from './audio/synthesize'
import { active, invalidate, Queue, type Output } from './audio/queue'
import { chat, listModels, speak } from './providers'
import { Library } from './db'

export class Studio {
  private currentBook: Book | null
  settings: Settings
  queue: Queue
  constructor(readonly db: Library, readonly ffmpeg: string, emit: (job: Job) => void) {
    this.settings = db.settings()
    const saved = db.load()
    this.currentBook = saved?.book ?? (db.initialized ? null : demoBook())
    this.queue = new Queue(db,ffmpeg,emit,saved?.job ?? null)
    this.sync()
  }
  get book(): Book {
    if (!this.currentBook) throw new Error('请先导入或打开一部作品。')
    return this.currentBook
  }
  private sync(book = this.currentBook, job = this.queue.job) {
    if (!book) return
    invalidate(book,this.settings,this.db.cache)
    this.db.save(book,job)
  }
  state(): State { return {book:this.currentBook, settings:this.settings, books:this.db.list(), job:this.queue.job} }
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
      if (this.currentBook) await this.queue.control(this.currentBook,cmd.type)
      return this.state()
    }
    if ((this.queue.busy || active(this.queue.job)) && cmd.type !== 'chapter') throw new Error('请等待当前任务完成或先停止任务。')
    switch (cmd.type) {
      case 'create': {
        const book = makeBook(cmd.title,cmd.text)
        this.sync(book,null)
        this.currentBook = book; this.queue.job = null; break
      }
      case 'open': {
        const saved = this.db.load(cmd.id)!
        this.sync(saved.book,saved.job)
        this.currentBook = saved.book; this.queue.job = saved.job; break
      }
      case 'removeBook': {
        if (cmd.id !== this.book.id) throw new Error('只能删除当前作品。')
        const next = this.db.removeBook(cmd.id)
        if (next) invalidate(next.book,this.settings,this.db.cache)
        this.currentBook = next?.book ?? null; this.queue.job = next?.job ?? null; break
      }
      case 'removeChapter': {
        const book = removeChapter(this.book,cmd.id)
        this.db.removeChapter(book,cmd.id)
        this.currentBook = book; this.queue.job = null; break
      }
      case 'removeSegment': {
        const { book, chapter } = removeSegment(this.book,cmd.id)
        this.db.save(book,null,[chapter])
        this.currentBook = book; this.queue.job = null; break
      }
      case 'chapter': {
        const book = this.book
        if (!book.chapters.some(ch => ch.id === cmd.id)) throw new Error('章节不存在。')
        book.chapterId = cmd.id; this.db.save(book,this.queue.job,[]); break
      }
      case 'role':
        if (cmd.role.voiceId && !this.settings.voices.some(v => v.id === cmd.role.voiceId)) throw new Error('音色不存在。')
        setRole(this.book,cmd.role); this.sync(); break
      case 'mergeRole':
        mergeRole(this.book,cmd.from,cmd.into); this.sync(); break
      case 'line': {
        const book = this.book
        const chapter = editLine(book,cmd)
        invalidate(book,this.settings,this.db.cache,[chapter])
        this.db.save(book,this.queue.job,[chapter]); break
      }
      case 'export': {
        const book = this.book
        if (!outputs?.length || outputs.some(o => !o.lines.length || o.lines.some(l => !l.audio))) throw new Error('请先完成所有片段的配音。')
        // 文件对话框打开时可能切换作品或删除内容，不启动引用旧台词的导出。
        const selected = new Set(scopeLines(book,cmd.scope))
        if (outputs.some(o => o.lines.some(line => !selected.has(line)))) throw new Error('导出范围已变更，请重新选择。')
        this.queue.start(book,this.settings,'export',cmd.scope,outputs); break
      }
      case 'annotate':
        this.queue.start(this.book,this.settings,cmd.type,cmd.scope,[],cmd.mode); break
      case 'analyze': case 'direct': case 'synthesize':
        this.queue.start(this.book,this.settings,cmd.type,cmd.scope); break
      default: this.saveSettings(cmd as SettingsChange)
    }
    return this.state()
  }
  async audio(id: string) {
    const line = scopeLines(this.book,{segmentId:id})[0]
    if (!line?.audio) throw new Error('该句还没有生成音频。')
    const audio = line.audio
    try { return {mime:'audio/wav', bytes:await readFile(join(this.db.cache,audio + '.wav'))} }
    catch {
      if (this.currentBook && line.audio === audio && scopeLines(this.currentBook,{segmentId:id})[0] === line) {
        delete line.audio; this.sync()
      }
      throw new Error('音频缓存不存在，请重新生成。')
    }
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
