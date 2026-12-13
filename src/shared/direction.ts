import { resolveVoice } from './audio'
import type { Book, Provider, Segment, Settings } from './types'

export type Direction = NonNullable<Segment['direction']>
export const exampleLibrary = `依据前后文判断，克制使用。仅在确有需要时插入标签，普通叙述可不加。
[低声] 语气：贴近耳边，压低声音。
[惊喜] 情绪：遇到意料之外的好消息。
[叹气] 副语言：在无奈停顿处轻叹。`

let cached: { text: string; tags: Set<string>; hash: string } | undefined
function digest(value: string) {
  let a = 2166136261, b = 5381
  for (let i = 0; i < value.length; i++) {
    a = Math.imul(a ^ value.charCodeAt(i), 16777619)
    b = Math.imul(b, 33) ^ value.charCodeAt(i)
  }
  return `${a >>> 0}-${b >>> 0}`
}

function library(text: string) {
  if (cached?.text === text) return cached
  const tags = new Set<string>()
  for (const row of text.split(/\r?\n/)) {
    const line = row.trim()
    if (!line.startsWith('[')) continue
    const match = /^\[([^\[\]\x00-\x1f]{1,80})\]\s*\S/.exec(line)
    if (!match || match[1].trim() !== match[1]) throw new Error('标签应写成「[标签] 描述」，名称不超过 80 字。')
    if (tags.has(match[1])) throw new Error(`标签重复：[${match[1]}]。`)
    tags.add(match[1])
  }
  if (text.trim() && !tags.size) throw new Error('规则库至少需要一行「[标签] 描述」。')
  return cached = { text, tags, hash: digest(text) }
}

export function validateLibrary(text: string): void { library(text) }

export function signature(book: Book, p: Provider, line: Segment) {
  const role = book.roles.find(r => r.id === line.roleId)
  return digest(JSON.stringify([p.id, p.tagMode ?? 'inline', library(p.tagLibrary ?? '').hash,
    line.text, line.roleId, role?.name, role?.aliases]))
}

export function checkDirection(p: Provider, text: string, d: Direction) {
  const { tags } = library(p.tagLibrary ?? '')
  const invalid = new Error('语音标记含未授权标签或改动了原文，请重试。')
  if (!tags.size || typeof d.marked !== 'string') throw invalid
  for (const field of [d.tone, d.emotion, d.paralanguage]) {
    if (field !== '' && !tags.has(field)) throw invalid
  }
  // 原文可能已有方括号。逐字对齐，只允许跳过完整的库内标签。
  let i = 0, count = 0
  for (let j = 0; j < d.marked.length;) {
    const token = d.marked[j] === '[' && /^\[([^\[\]]{1,80})\]/.exec(d.marked.slice(j, j + 82))
    if (token && tags.has(token[1]) && !text.startsWith(token[0], i)) {
      if (++count > 64) throw invalid
      j += token[0].length
    } else {
      const cp = text.codePointAt(i)
      if (cp === undefined || cp !== d.marked.codePointAt(j)) throw invalid
      const size = cp > 0xffff ? 2 : 1
      i += size; j += size
    }
  }
  if (i !== text.length) throw invalid
}

export function validDirection(book: Book, settings: Settings, line: Segment): boolean {
  const p = resolveVoice(book, settings, line)?.provider
  if (!p?.tagLibrary?.trim() || !line.direction) return false
  try {
    if (line.direction.signature !== signature(book, p, line)) return false
    checkDirection(p, line.text, line.direction)
    return true
  } catch { return false }
}
