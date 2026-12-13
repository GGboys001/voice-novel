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
  private atomic(fn: () => void) {
    this.db.exec('BEGIN IMMEDIATE')
    try { fn(); this.db.exec('COMMIT') } catch (e) { this.db.exec('ROLLBACK'); throw e }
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
  list() {
    return this.db.prepare('SELECT id, title, updated, count FROM projects ORDER BY updated DESC').all() as unknown as BookInfo[]
  }
  load(id = this.get('current')): {book: Book; job: Job | null} | null {
    if (!id) return null
    const row = this.db.prepare('SELECT data, job FROM projects WHERE id=?').get(id)
    if (!row) throw new Error('找不到这部作品。')
    const book: Book = JSON.parse(row.data as string)
    book.chapters = this.db.prepare('SELECT data FROM chapters WHERE project=? ORDER BY seq').all(id)
      .map(c => JSON.parse(c.data as string))
    const job: Job | null = JSON.parse(row.job as string)
    if (job?.state === 'running' || job?.state === 'paused') {
      job.state = 'interrupted'
      job.message = '上次任务中断，已保留完成的片段。'
    }
    this.set('current', id)
    return { book, job }
  }
  // 配音时只重写有变化的章节，进度和片段在同一个事务提交。
  save(book: Book, job: Job | null, dirty?: Chapter[]) {
    const { chapters, ...info } = book
    this.atomic(() => {
      this.db.prepare('INSERT OR REPLACE INTO projects VALUES (?,?,?,?,?,?)')
        .run(book.id, book.title, Date.now(), chapters.length, JSON.stringify(info), JSON.stringify(job))
      const put = this.db.prepare('INSERT OR REPLACE INTO chapters VALUES (?,?,?,?)')
      if (dirty) for (const ch of dirty) put.run(book.id, chapters.indexOf(ch), ch.id, JSON.stringify(ch))
      else chapters.forEach((ch, seq) => put.run(book.id, seq, ch.id, JSON.stringify(ch)))
      this.set('current', book.id)
    })
  }
  close() { this.db.close() }
}
