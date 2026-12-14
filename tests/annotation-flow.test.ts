import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Library } from '../src/main/db'
import { Studio } from '../src/main/studio'
import { newProvider } from '../src/shared/providers'
import { command } from '../src/shared/schemas'
import type { AnnotationMode, Book, Job, Scope, Segment } from '../src/shared/types'

type Prompt = {
  library?: string
  lines: { id: string; text: string; speaker?: string; issue?: string }[]
  neighbors?: { id: string; speaker: string | null }[]
}
const reply = (content: unknown) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }))
const row = (id: string, text: string, roleId = '', locked = false): Segment => ({ id, text, source: text, roleId, locked })
const libraryA = '(轻笑) 轻轻地笑'
const libraryB = '[低声] 压低声音'

let root: string
let db: Library
let studio: Studio
let events: Job[]
let calls: Prompt[]

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'vn-annotation-'))
  db = new Library(root, { encryptString: plain => Buffer.from(plain), decryptString: bytes => bytes.toString() })
  const book: Book = {
    id: 'book', title: '测试作品', chapterId: 'first',
    chapters: [
      { id: 'first', title: '第一章', segments: [
        row('a', '“好啊。”'), row('b', '“要下雨了。”'), row('manual', '“我就是老包。”', 'bao', true)
      ] },
      { id: 'second', title: '第二章', segments: [
        row('c', '“谁在那里？”'), row('n', '街上空无一人。', 'narrator')
      ] }
    ],
    roles: [
      { id: 'narrator', name: '旁白', aliases: [], voiceId: '', color: 0 },
      { id: 'bao', name: '包子', aliases: ['老包'], voiceId: 'voice-a', color: 1 },
      { id: 'lu', name: '陆青', aliases: [], voiceId: 'voice-b', color: 2 }
    ]
  }
  db.save(book, null)
  events = []; calls = []
  studio = new Studio(db, '', job => events.push(job))
  const url = 'http://127.0.0.1:1/v1'
  await studio.dispatch({ type: 'provider', provider: { ...newProvider('llm'), id: 'llm', url, model: 'mock-llm' } })
  await studio.dispatch({ type: 'provider', provider: { ...newProvider('tts'), id: 'tts-a', url, model: 'mock-tts', tagLibrary: libraryA } })
  await studio.dispatch({ type: 'provider', provider: { ...newProvider('tts'), id: 'tts-b', url, model: 'mock-tts', tagLibrary: libraryB } })
  for (const id of ['a', 'b']) await studio.dispatch({ type: 'voice', voice: { id: `voice-${id}`, name: id, providerId: `tts-${id}`, voiceId: 'same-server-voice', speed: 1 } })
})

afterEach(async () => {
  try {
    if (studio?.queue.busy) await studio.dispatch({ type: 'cancel' })
  } finally {
    vi.restoreAllMocks()
    db?.close()
    rmSync(root, { recursive: true, force: true })
  }
})

function mock(handle: (prompt: Prompt) => Response | Promise<Response>) {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
    const { messages } = JSON.parse(String(init?.body))
    const prompt: Prompt = JSON.parse(messages[1].content)
    calls.push(prompt)
    return handle(prompt)
  })
}

const line = (id: string) => studio.book.chapters.flatMap(ch => ch.segments).find(item => item.id === id)!
const start = (mode: AnnotationMode, scope: Scope = {}) => studio.dispatch(command.parse({ type: 'annotate', mode, scope }))
const tag = (prompt: Prompt) => reply(prompt.lines.map(({ id, text }) => ({ id, marked: `${prompt.library === libraryA ? '(轻笑)' : '[低声]'}${text}` })))

describe('切分与标注统一任务', () => {
  it('联合模式复核单条、保留手动角色，整书识别完成后按新绑定分库打标签', async () => {
    mock(prompt => {
      if (prompt.library) return tag(prompt)
      return reply(prompt.lines.map(({ id, issue }) => ({ id, speaker: id === 'a' ? '老包' : id === 'b' && issue ? '陆青' : id === 'n' ? '旁白' : null })))
    })
    await start('both')
    await studio.queue.wait()

    expect(calls.filter(call => !call.library).map(call => call.lines.map(l => l.id))).toEqual([['a', 'b'], ['b'], ['c', 'n'], ['c']])
    expect(calls[1].neighbors).toEqual(expect.arrayContaining([{ id: 'manual', text: '“我就是老包。”', speaker: '包子' }]))
    expect(calls.slice(4).map(({ library, lines }) => [library, lines.map(l => [l.id, l.speaker])])).toEqual([
      [libraryA, [['a', '包子'], ['manual', '包子']]], [libraryB, [['b', '陆青']]]
    ])
    expect(line('manual')).toMatchObject({ roleId: 'bao', locked: true })
    expect(line('b').direction?.marked).toBe('[低声]“要下雨了。”')
    expect(line('c').roleId).toBe('')
    expect(line('c').error).toBeUndefined()
    expect(studio.queue.job).toMatchObject({ kind: 'annotate', total: 5, done: 5, failed: 0, pending: 1, skippedTags: 1 })
    expect(studio.queue.job?.message).toContain('可在「待确认」中校对')
    expect(events.some(job => job.message.includes('正在复核 1 句的说话人'))).toBe(true)
    expect(db.load()?.book.chapters[0].segments[1].direction?.marked).toBe('[低声]“要下雨了。”')
  })

  it('单独识别、单独打标各只执行所选阶段，保留单句强制重标', async () => {
    mock(prompt => prompt.library ? tag(prompt) : reply(prompt.lines.map(({ id }) => ({ id, speaker: '包子' }))))
    await start('speakers', { chapterId: 'first' })
    await studio.queue.wait()
    expect(calls.map(call => call.lines.map(l => l.id))).toEqual([['a', 'b']])
    expect(line('a').roleId).toBe('bao')
    expect(line('a').direction).toBeUndefined()
    expect(line('c').roleId).toBe('')

    await start('tags', { chapterId: 'first' })
    await studio.queue.wait()
    expect(calls.at(-1)?.library).toBe(libraryA)
    expect(line('a').direction?.marked).toBe('(轻笑)“好啊。”')
    const before = calls.length
    await expect(start('tags', { chapterId: 'first' })).rejects.toThrow('没有需要处理')
    await start('tags', { chapterId: 'first', segmentId: 'manual' })
    await studio.queue.wait()
    expect(calls).toHaveLength(before + 1)
    expect(calls.at(-1)?.lines.map(l => l.id)).toEqual(['manual'])
  })

  it('联合模式不会因说话人刚确认而丢失原来的待确认选区', async () => {
    mock(prompt => prompt.library ? tag(prompt) : reply(prompt.lines.map(({ id }) => ({ id, speaker: '陆青' }))))
    await start('both', { chapterId: 'first', onlyPending: true })
    await studio.queue.wait()
    expect(calls.map(call => call.lines.map(l => l.id))).toEqual([['a', 'b'], ['a', 'b']])
    expect(line('manual').direction).toBeUndefined()
    expect(line('a').direction?.marked).toBe('[低声]“好啊。”')
    expect(studio.queue.job).toMatchObject({ total: 2, done: 2, failed: 0 })
  })

  it('鉴权拒绝后不复核，也不让后续章节继续撞同一错误', async () => {
    mock(() => new Response(null, { status: 401 }))
    await start('both')
    await studio.queue.wait()
    expect(calls).toHaveLength(1)
    expect(events.some(job => job.message.includes('正在复核'))).toBe(false)
    expect(studio.queue.job).toMatchObject({ total: 5, done: 5, failed: 5 })
    expect(line('a').error).toContain('HTTP 401')
    expect(line('c').error).toContain('HTTP 401')
    expect(line('manual').roleId).toBe('bao')
  })

  it.each(['resume', 'cancel'] as const)('复核开始前可等待暂停，随后 %s', async action => {
    let firstReply: () => void = () => {}
    const first = new Promise<void>(resolve => { firstReply = resolve })
    mock(async prompt => {
      if (calls.length === 1) {
        await studio.dispatch({ type: 'pause' })
        firstReply()
      }
      return reply(prompt.lines.map(({ id, issue }) => ({ id, speaker: issue ? '包子' : null })))
    })
    await start('speakers', { segmentId: 'a' })
    await first
    expect(studio.queue.job?.state).toBe('paused')
    expect(calls).toHaveLength(1)
    await studio.dispatch({ type: action })
    await studio.queue.wait()
    if (action === 'resume') {
      expect(calls).toHaveLength(2)
      expect(line('a').roleId).toBe('bao')
      expect(studio.queue.job).toMatchObject({ state: 'finished', done: 1, failed: 0 })
    } else {
      expect(calls).toHaveLength(1)
      expect(line('a').error).toBeUndefined()
      expect(studio.queue.job).toMatchObject({ state: 'interrupted', done: 0, failed: 0 })
    }
  })
})
