import { randomUUID } from 'node:crypto'
import type { Book, Command, Role, Segment } from '../../shared/types'
import { parseChapters } from './import'
import { segment } from './segment'

export function makeBook(title: string, text: string): Book {
  const chapters = parseChapters(text).map(c => ({ id: randomUUID(), title: c.title, segments: segment(c.text) }))
    .filter(c => c.segments.length)
  if (!chapters.length) throw new Error('没有可朗读的内容，请检查章节正文。')
  return {id: randomUUID(), title, chapters, roles: [{id: 'narrator', name: '旁白', aliases: [], voiceId: '', color: 0}], chapterId: chapters[0].id}
}

export function demoBook(): Book {
  const roles = ['旁白', '林澈', '沈遥', '老周'].map((name, i) => ({
    name, id: i ? randomUUID() : 'narrator', color: i, voiceId: '', aliases: []
  }))
  const chapters = [
    ['雾港来信', '0入夜，海雾漫过旧码头。灯塔的光从窗前扫过，照亮了柜台上的一封信。', '1“沈遥，你还记得我们小时候玩的那个游戏吗？”', '0林澈把信封翻了过来，背面画着一只蓝色的纸船。', '2“把信藏进船里，等涨潮的时候放出去？”', '1“对。可是这封信，是明天寄出的。”', '0门上的铜铃响了一声。老周站在门口，雨水顺着帽檐往下滴。', '3“末班船要开了。你们到底走不走？”', '2“等一下，周叔。这艘船今晚开到哪儿？”', '0老周没有回答，只把一张褪了色的船票压在信封上。'],
    ['最后一班渡轮', '0船身离岸时，整座港口的灯同时熄灭了。', '3“把票收好，回来还得用。”', '1“那我们什么时候回来？”', '0码头上，一盏手提灯在雾里晃了两下。'],
    ['海上的钟声', '0午夜十二点，海面下传来钟声。', '2“听见了吗？是学校里的那口钟。”', '1“可学校早就不在了。”'],
    ['没有名字的岛', '0退潮后，一条湿漉漉的石阶露了出来。', '3“沿着石阶上去，别回头。”', '2“你不跟我们一起吗？”'],
    ['蓝色纸船', '0石阶尽头，一只蓝色纸船搁在旧课桌上。', '1“原来它真的漂到了这里。”', '2“你看，里面还有一封信。”'],
    ['潮汐之后', '0清晨，第一缕阳光照进邮局。林澈提起笔，在信纸上写下日期。', '1“这一次，该轮到我们回信了。”']
  ].map(([title, ...lines], i) => ({id: randomUUID(), title: `第${'一二三四五六'[i]}章  ${title}`,
    segments: lines.map(line => ({id: randomUUID(), source: line.slice(1), text: line.slice(1), roleId: roles[Number(line[0])].id, locked: false}))}))
  return {id:'demo', title:'潮汐邮局', roles, chapters, chapterId: chapters[0].id}
}

export function setRole(book: Book, role: Role) {
  const names = [role.name, ...role.aliases]
  if (new Set(names).size !== names.length || book.roles.some(r => r.id !== role.id && [r.name, ...r.aliases].some(n => names.includes(n)))) {
    throw new Error('角色名或别名重复。若为同一人物，请合并角色。')
  }
  if (role.id === 'narrator' && role.name !== '旁白') throw new Error('旁白不可重命名。')
  const found = book.roles.find(r => r.id === role.id)
  if (found) Object.assign(found, role)
  else book.roles.push(role)
}

export function mergeRole(book: Book, from: string, into: string) {
  const a = book.roles.find(r => r.id === from)
  const b = book.roles.find(r => r.id === into)
  if (!a || !b || from === into || [from,into].includes('narrator')) throw new Error('请选择两个不同的人物。')
  b.aliases = [...new Set([...b.aliases, a.name, ...a.aliases])].filter(n => n !== b.name)
  book.roles = book.roles.filter(r => r !== a)
  for (const ch of book.chapters) for (const line of ch.segments) {
    if (line.roleId === from) { line.roleId = into; line.locked = true; delete line.error }
  }
}

export function removeChapter(book: Book, id: string): Book {
  const index = book.chapters.findIndex(ch => ch.id === id)
  if (index < 0) throw new Error('章节不存在。')
  if (book.chapters.length === 1) throw new Error('每部作品至少保留一章。')
  const chapters = book.chapters.filter(ch => ch.id !== id)
  const chapterId = book.chapterId === id ? (chapters[index] ?? chapters[index - 1]).id : book.chapterId
  return { ...book, chapters, chapterId }
}

export function removeSegment(book: Book, id: string) {
  const original = book.chapters.find(ch => ch.segments.some(line => line.id === id))
  if (!original) throw new Error('台词不存在。')
  if (original.segments.length === 1) throw new Error('每章至少保留一条台词。')
  const chapter = { ...original, segments: original.segments.filter(line => line.id !== id) }
  return { book: { ...book, chapters: book.chapters.map(ch => ch === original ? chapter : ch) }, chapter }
}

export function editLine(book: Book, cmd: Extract<Command, {type: 'line'}>) {
  const chapter = book.chapters.find(ch => ch.segments.some(s => s.id === cmd.id))
  if (!chapter || (cmd.roleId && !book.roles.some(r => r.id === cmd.roleId))) throw new Error('找不到片段或角色。')
  const lines = chapter.segments, index = lines.findIndex(s => s.id === cmd.id)
  const original = lines[index]
  const line: Segment = { ...original, roleId: cmd.roleId, text: cmd.text, locked: !!cmd.roleId, error: undefined }
  if (cmd.splitAt) {
    const left = cmd.text.slice(0, cmd.splitAt).trim(), right = cmd.text.slice(cmd.splitAt).trim()
    if (!left || !right || /[\uD800-\uDBFF]$/.test(left)) throw new Error('请在两个完整的字之间拆分。')
    if (cmd.text !== line.source) throw new Error('请先还原原文再拆分，避免原文错位。')
    line.text = left; line.source = cmd.text.slice(0, cmd.splitAt)
    lines.splice(index + 1, 0, {id: randomUUID(), text: right, source: cmd.text.slice(cmd.splitAt), roleId: cmd.roleId, locked: !!cmd.roleId})
  } else if (cmd.mergeNext) {
    const next = lines[index + 1]
    if (!next) throw new Error('本章最后一句不能向后合并。')
    line.source += next.source; line.text += next.text
    lines.splice(index + 1, 1)
  }
  lines[index] = line
  return chapter
}
