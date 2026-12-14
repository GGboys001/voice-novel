import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fingerprint } from '../src/main/audio/synthesize'
import { Library, type Cipher } from '../src/main/db'
import { Studio } from '../src/main/studio'
import { newProvider } from '../src/shared/providers'
import { command } from '../src/shared/schemas'
import type { Command, Job, Kind } from '../src/shared/types'

const cipher: Cipher = { encryptString: value => Buffer.from(value), decryptString: value => value.toString() }
const testProvider = (kind: Kind) => ({...newProvider(kind), url:'http://127.0.0.1:12345/v1'})
const story = '第一章 潮声\n同一句。\n另一句。\n第二章 海雾\n同一句。\n第三章 晚灯\n灯还亮着。'
const finished: Job = {kind:'export', scope:{}, state:'finished', done:1, total:1, failed:0, message:'音频已导出'}

let dir: string, db: Library, studio: Studio
function restart() {
  db.close()
  db = new Library(dir,cipher)
  studio = new Studio(db,'unused',() => {})
}
function inspect<T>(fn: (sqlite: DatabaseSync) => T): T {
  const sqlite = new DatabaseSync(join(dir,'studio.sqlite'))
  try { return fn(sqlite) } finally { sqlite.close() }
}
function chapterRows(id: string) {
  return inspect(sqlite => sqlite.prepare('SELECT id, seq FROM chapters WHERE project=? ORDER BY seq').all(id))
}
async function create(title: string, text = story) {
  await studio.dispatch({type:'create', title, text})
  return studio.book
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(),'vn-delete-'))
  db = new Library(dir,cipher)
  studio = new Studio(db,'unused',() => {})
})
afterEach(async () => {
  try { if (studio.queue.busy) await studio.dispatch({type:'cancel'}) }
  finally { vi.restoreAllMocks(); db.close(); rmSync(dir,{recursive:true,force:true}) }
})

describe('作品、章节与台词删除', () => {
  it('校验三个 IPC 命令的 ID', () => {
    for (const type of ['removeBook','removeChapter','removeSegment']) {
      expect(command.parse({type,id:'目标'})).toEqual({type,id:'目标'})
      for (const id of [undefined, '', 1, 'a'.repeat(101)]) expect(command.safeParse({type,id}).success).toBe(false)
    }
  })

  it('只允许删除当前作品及其内容，删除作品后选最近的保留作品并恢复该作品的任务', async () => {
    const demo = studio.book
    const older = await create('较早的作品')
    const recent = await create('最近的作品')
    db.save(recent,{...finished,state:'paused'})
    const current = await create('当前作品')

    await expect(studio.dispatch({type:'removeBook',id:older.id})).rejects.toThrow('只能删除当前作品')
    await expect(studio.dispatch({type:'removeChapter',id:demo.chapters[0].id})).rejects.toThrow('章节不存在')
    await expect(studio.dispatch({type:'removeSegment',id:demo.chapters[0].segments[0].id})).rejects.toThrow('台词不存在')
    expect(studio.book).toBe(current)

    const state = await studio.dispatch({type:'removeBook',id:current.id})
    expect(state.book?.id).toBe(recent.id)
    expect(state.job?.state).toBe('interrupted')
    const savedJob = inspect(sqlite => sqlite.prepare('SELECT job FROM projects WHERE id=?').get(recent.id)?.job)
    expect(JSON.parse(savedJob as string)).toEqual(state.job)
    expect(state.books.map(b => b.id)).toEqual([recent.id,older.id,demo.id])
    expect(chapterRows(current.id)).toEqual([])
    expect(chapterRows(recent.id)).toHaveLength(3)
    await expect(studio.dispatch({type:'open',id:current.id})).rejects.toThrow('找不到这部作品')
    restart()
    expect(studio.book.id).toBe(recent.id)
    expect(studio.queue.job?.state).toBe('interrupted')
  })

  it('删除选中章节时优先选下一章，否则选上一章；删非选中章不切换，并持久化顺序和计数', async () => {
    const book = await create('章节测试',story + '\n第四章 远山\n天色未亮。')
    const [first, second, third, last] = book.chapters
    await studio.dispatch({type:'chapter',id:second.id})
    await studio.dispatch({type:'removeChapter',id:second.id})
    expect(studio.book.chapterId).toBe(third.id)
    await studio.dispatch({type:'removeChapter',id:first.id})
    expect(studio.book.chapterId).toBe(third.id)
    await studio.dispatch({type:'chapter',id:last.id})
    const state = await studio.dispatch({type:'removeChapter',id:last.id})
    expect(state.book?.chapterId).toBe(third.id)
    expect(state.books.find(b => b.id === book.id)?.count).toBe(1)
    expect(chapterRows(book.id)).toEqual([{id:third.id, seq:0}])
    await expect(studio.dispatch({type:'removeChapter',id:third.id})).rejects.toThrow('至少保留一章')
    restart()
    expect(studio.book.chapterId).toBe(third.id)
    expect(studio.book.chapters).toEqual([third])
  })

  it('仅删除目标台词，保护每章最后一条，保留共享缓存和导出文件并清理旧任务', async () => {
    const tts = testProvider('tts')
    const voice = {id:'test-voice', name:'音色', providerId:tts.id, voiceId:'sample', speed:1}
    await studio.dispatch({type:'provider',provider:tts,key:'test-key'})
    await studio.dispatch({type:'voice',voice})
    const book = await create('台词测试')
    const [first, second] = book.chapters
    const [removed, retained] = first.segments
    const shared = second.segments[0]
    book.roles[0].voiceId = voice.id
    const hash = fingerprint(tts,voice,shared.text)
    const cachedFile = join(db.cache,`${hash}.wav`), exportedFile = join(dir,'已导出.wav')
    writeFileSync(cachedFile,'缓存')
    writeFileSync(exportedFile,'导出')
    for (const line of [removed,shared]) Object.assign(line,{roleId:'narrator',audio:hash,duration:1})
    db.save(book,{...finished,scope:{segmentId:removed.id}})
    restart()

    const stale = studio.book.chapters[0].segments[0]
    const state = await studio.dispatch({type:'removeSegment',id:removed.id})
    expect(state.book?.chapterId).toBe(first.id)
    expect(state.book?.chapters[0].segments).toEqual([retained])
    expect(state.job).toBeNull()
    await expect(studio.dispatch({type:'export',scope:{},format:'wav',gapMs:0,separate:false},[
      {file:exportedFile,lines:[stale],gap:0}
    ])).rejects.toThrow('导出范围已变更')
    await expect(studio.dispatch({type:'removeSegment',id:retained.id})).rejects.toThrow('至少保留一条台词')
    await expect(studio.audio(removed.id)).rejects.toThrow('该句还没有生成音频')
    restart()
    expect(studio.book.chapters[0].segments).toEqual([retained])
    expect(studio.queue.job).toBeNull()
    expect((await studio.audio(shared.id)).bytes.toString()).toBe('缓存')
    await studio.dispatch({type:'removeChapter',id:second.id})
    await studio.dispatch({type:'removeBook',id:book.id})
    expect(readFileSync(cachedFile,'utf8')).toBe('缓存')
    expect(readFileSync(exportedFile,'utf8')).toBe('导出')
  })

  it('阻止活动或暂停任务期间的三种删除，取消后可删除', async () => {
    vi.spyOn(globalThis,'fetch').mockImplementation((_url,init) => new Promise((_resolve,reject) => {
      const signal = init?.signal!
      if (signal.aborted) reject(signal.reason)
      else signal.addEventListener('abort',() => reject(signal.reason),{once:true})
    }))
    const book = await create('任务测试')
    await studio.dispatch({type:'provider',provider:testProvider('llm')})
    await studio.dispatch({type:'analyze',scope:{chapterId:book.chapters[0].id}})
    const deletions: Command[] = [
      {type:'removeBook',id:book.id},
      {type:'removeChapter',id:book.chapters[0].id},
      {type:'removeSegment',id:book.chapters[0].segments[0].id}
    ]
    expect(studio.queue.job?.state).toBe('running')
    for (const cmd of deletions) await expect(studio.dispatch(cmd)).rejects.toThrow('请等待当前任务完成或先停止任务')
    await studio.dispatch({type:'pause'})
    expect(studio.queue.job?.state).toBe('paused')
    for (const cmd of deletions) await expect(studio.dispatch(cmd)).rejects.toThrow('请等待当前任务完成或先停止任务')
    expect(studio.book).toBe(book)
    await studio.dispatch({type:'cancel'})
    expect(studio.queue.job?.state).toBe('interrupted')
    expect((await studio.dispatch(deletions[1])).job).toBeNull()
    expect(db.load()?.job).toBeNull()
  })

  it('首次启动有示例，但删光后重启仍为空；空态能配置、导入和恢复', async () => {
    expect(studio.book.id).toBe('demo')
    expect(await studio.dispatch({type:'removeBook',id:'demo'})).toMatchObject({book:null,books:[],job:null})
    restart()
    expect(studio.state()).toMatchObject({book:null,books:[],job:null})
    await expect(studio.dispatch({type:'chapter',id:'not-found'})).rejects.toThrow('请先导入或打开一部作品')
    await expect(studio.dispatch({type:'open',id:'demo'})).rejects.toThrow('找不到这部作品')
    await expect(studio.dispatch({type:'analyze',scope:{}})).rejects.toThrow('请先导入或打开一部作品')
    await expect(studio.audio('not-found')).rejects.toThrow('请先导入或打开一部作品')
    expect(await studio.dispatch({type:'dismiss'})).toMatchObject({book:null,books:[],job:null})
    const provider = testProvider('llm')
    await studio.dispatch({type:'provider',provider,key:'test-key'})
    restart()
    expect(studio.state()).toMatchObject({book:null,books:[],job:null,settings:{llmId:provider.id}})
    expect(db.secret(provider.id)).toBe('test-key')
    const book = await create('重新导入')
    restart()
    expect(studio.book).toEqual(book)
    expect(studio.state().books.map(b => b.id)).toEqual([book.id])
  })

  it('数据库提交失败时回滚删除，不提前更改内存作品或任务', async () => {
    const book = await create('事务测试')
    studio.queue.job = finished
    db.save(book,finished)
    const state = structuredClone(studio.state())
    const rows = chapterRows(book.id)
    inspect(sqlite => sqlite.exec(`
      CREATE TRIGGER deny_project_save BEFORE INSERT ON projects BEGIN SELECT RAISE(ABORT,'deny save'); END;
      CREATE TRIGGER deny_project_delete BEFORE DELETE ON projects BEGIN SELECT RAISE(ABORT,'deny delete'); END;
    `))
    await expect(studio.dispatch({type:'removeChapter',id:book.chapters[0].id})).rejects.toThrow('deny save')
    await expect(studio.dispatch({type:'removeSegment',id:book.chapters[0].segments[0].id})).rejects.toThrow('deny save')
    await expect(studio.dispatch({type:'removeBook',id:book.id})).rejects.toThrow('deny delete')
    expect(studio.state()).toEqual(state)
    expect(db.load()).toEqual({book,job:finished})
    expect(chapterRows(book.id)).toEqual(rows)
  })
})
