import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { mkdirSync } from 'node:fs'
import type { Book, BookInfo, Chapter, Job, Settings } from '../shared/types'

export interface Cipher { encryptString(plain: string): Buffer; decryptString(blob: Buffer): string }

export class Library {
  readonly cache: string
  private db: DatabaseSync
  constructor(root: string, private cipher: Cipher) {
    this.cache = join(root, 'audio')
    mkdirSync(this.cache, { recursive: true })
    this.db = new DatabaseSync(join(root, 'studio.sqlite'))
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS kv (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS secrets (id TEXT PRIMARY KEY, value BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, title TEXT, updated INTEGER, count INTEGER, data TEXT, job TEXT);
      CREATE TABLE IF NOT EXISTS chapters (project TEXT, seq INTEGER, id TEXT PRIMARY KEY, data TEXT);
      CREATE INDEX IF NOT EXISTS chapter_order ON chapters (project, seq);
    `)
  }
  private atomic<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try { const result = fn(); this.db.exec('COMMIT'); return result }
    catch (e) { this.db.exec('ROLLBACK'); throw e }
  }
  private get(id: string) {
    return this.db.prepare('SELECT data FROM kv WHERE id=?').get(id)?.data as string | undefined
  }
  private set(id: string, data: string) {
    this.db.prepare('INSERT OR REPLACE INTO kv VALUES (?,?)').run(id, data)
  }
  settings(): Settings {
    const raw = this.get('settings')
    return raw ? JSON.parse(raw) : { providers: [], voices: [], llmId: '' }
  }
  secret(id: string) {
    const value = this.db.prepare('SELECT value FROM secrets WHERE id=?').get(id)?.value
    if (!value) return ''
    try { return this.cipher.decryptString(Buffer.from(value as Uint8Array)) }
    catch { throw new Error('无法使用当前 Windows 用户解密密钥，请重新输入。') }
  }
  saveSettings(settings: Settings, id?: string, key?: string) {
    this.atomic(() => {
      if (id && key !== undefined) {
        if (key) this.db.prepare('INSERT OR REPLACE INTO secrets VALUES (?,?)').run(id, this.cipher.encryptString(key))
        else this.db.prepare('DELETE FROM secrets WHERE id=?').run(id)
      }
      this.set('settings', JSON.stringify(settings))
    })
  }
  // 缺少 current 代表尚未初始化；空字符串代表用户已经删光作品。
  get initialized() { return this.get('current') !== undefined }
  list() {
    return this.db.prepare('SELECT id, title, updated, count FROM projects ORDER BY updated DESC, rowid DESC').all() as unknown as BookInfo[]
  }
  load(id?: string): {book: Book; job: Job | null} | null {
    if (id !== undefined) {
      const saved = this.readBook(id)
      if (!saved) throw new Error('找不到这部作品。')
      return saved
    }
    const current = this.get('current')
    return (current ? this.readBook(current) : null) ?? this.latestBook()
  }
  private latestBook() {
    const id = this.db.prepare('SELECT id FROM projects ORDER BY updated DESC, rowid DESC LIMIT 1').get()?.id
    return typeof id === 'string' ? this.readBook(id) : null
  }
  private readBook(id: string): {book: Book; job: Job | null} | null {
    const row = this.db.prepare('SELECT data, job FROM projects WHERE id=?').get(id)
    if (!row) return null
    const book: Book = JSON.parse(row.data as string)
    book.chapters = this.db.prepare('SELECT data FROM chapters WHERE project=? ORDER BY seq').all(id)
      .map(c => JSON.parse(c.data as string))
    const job: Job | null = JSON.parse(row.job as string)
    if (job?.state === 'running' || job?.state === 'paused') {
      job.state = 'interrupted'
      job.message = '上次任务中断，已保留完成的片段。'
    }
    return { book, job }
  }
  private putProject(book: Book, job: Job | null) {
    const { chapters, ...info } = book
    this.db.prepare('INSERT OR REPLACE INTO projects VALUES (?,?,?,?,?,?)')
      .run(book.id, book.title, Date.now(), chapters.length, JSON.stringify(info), JSON.stringify(job))
    this.set('current', book.id)
  }
  // 配音时只重写有变化的章节，进度和片段在同一个事务提交。
  save(book: Book, job: Job | null, dirty?: Chapter[]) {
    const { chapters } = book
    this.atomic(() => {
      this.putProject(book,job)
      const put = this.db.prepare('INSERT OR REPLACE INTO chapters VALUES (?,?,?,?)')
      if (dirty) for (const ch of dirty) put.run(book.id, chapters.indexOf(ch), ch.id, JSON.stringify(ch))
      else chapters.forEach((ch, seq) => put.run(book.id, seq, ch.id, JSON.stringify(ch)))
    })
  }
  removeChapter(book: Book, id: string) {
    this.atomic(() => {
      const row = this.db.prepare('DELETE FROM chapters WHERE project=? AND id=? RETURNING seq').get(book.id,id)
      if (!row) throw new Error('章节不存在。')
      this.db.prepare('UPDATE chapters SET seq=seq-1 WHERE project=? AND seq>?').run(book.id,row.seq)
      this.putProject(book,null)
    })
  }
  removeBook(id: string) {
    return this.atomic(() => {
      this.db.prepare('DELETE FROM chapters WHERE project=?').run(id)
      if (!this.db.prepare('DELETE FROM projects WHERE id=?').run(id).changes) throw new Error('找不到这部作品。')
      const next = this.latestBook()
      if (next?.job?.state === 'interrupted') {
        this.db.prepare('UPDATE projects SET job=? WHERE id=?').run(JSON.stringify(next.job),next.book.id)
      }
      this.set('current', next?.book.id ?? '')
      return next
    })
  }
  close() { this.db.close() }
}
