import { resolveVoice } from './audio'
import type { Book, Provider, Segment, Settings } from './types'

export type Direction = NonNullable<Segment['direction']>
export const exampleLibrary = `依据前后文判断，克制使用。仅在确有需要时插入标签，普通叙述可不加。
[低声] 语气：贴近耳边，压低声音。
[惊喜] 情绪：遇到意料之外的好消息。
[叹气] 副语言：在无奈停顿处轻叹。`

const tagPattern = /^(?:\[([^\[\]\x00-\x1f]{1,80})\]|\(([^()\x00-\x1f]{1,80})\))/
const pauseDeclaration = /^<#x#>[ \t]+\S/
const pausePattern = /<#([0-9]+(?:\.[0-9]{1,2})?)#>/y
const declarationHelp = '「[标签] 描述」「(标签) 描述」或「<#x#> 描述」'
const maxTags = 64
type DirectionField = 'tone' | 'emotion' | 'paralanguage'
type ModelFields = Partial<Record<DirectionField, unknown>>
let cached: { text: string; tokens: Set<string>; names: Set<string>; allowPause: boolean; hash: string } | undefined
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
  const tokens = new Set<string>()
  const names = new Set<string>()
  let allowPause = false
  for (const row of text.split(/\r\n?|\n/)) {
    const line = row.trim()
    if (pauseDeclaration.test(line)) {
      if (allowPause) throw new Error('标签重复：<#x#>。停顿只需声明一次。')
      allowPause = true
      continue
    }
    if (!line.startsWith('[') && !line.startsWith('(')) continue
    const match = tagPattern.exec(line)
    const name = match?.[1] ?? match?.[2]
    if (!match || !name || name.trim() !== name || !line.slice(match[0].length).trim()) {
      throw new Error('标签应写成「[标签] 描述」或「(标签) 描述」，名称不超过 80 字。')
    }
    if (name.includes('<#')) throw new Error('普通标签名不能包含停顿标记。请单独写一行「<#x#> 描述」来启用停顿。')
    if (tokens.has(match[0])) throw new Error(`标签重复：${match[0]}。`)
    tokens.add(match[0])
    names.add(name)
  }
  if (text.trim() && !tokens.size && !allowPause) throw new Error(`规则库至少需要一行${declarationHelp}。`)
  return cached = { text, tokens, names, allowPause, hash: digest(text) }
}

export function validateLibrary(text: string): void { library(text) }

export function directionTagRules(text: string) {
  const { tokens, names, allowPause } = library(text)
  return { allowedTokens: [...tokens], allowedFieldNames: [...names], allowPause }
}

export function signature(book: Book, p: Provider, line: Segment) {
  const role = book.roles.find(r => r.id === line.roleId)
  return digest(JSON.stringify([p.id, p.tagMode ?? 'inline', library(p.tagLibrary ?? '').hash,
    line.text, line.roleId, role?.name, role?.aliases]))
}

function readDirectionFields(p: Provider, value: ModelFields, fromModel: boolean) {
  const { names } = library(p.tagLibrary ?? '')
  const read = (field: DirectionField) => {
    const v = value[field]
    if (typeof v === 'string' && (v === '' || names.has(v))) return v
    // 只清理新模型输出。持久化数据和合成前仍走严格校验，不能把未授权值传入请求模板。
    if (fromModel && p.tagMode !== 'fields') return ''
    const detail = typeof v === 'string' ? `值 ${JSON.stringify(v.slice(0, 82))} 未声明` : '缺失或不是字符串'
    throw new Error(`语音标记字段 ${field} 无效：${detail}。请填空字符串或当前 TTS 标签库中的名称（不带括号）。`)
  }
  return { tone: read('tone'), emotion: read('emotion'), paralanguage: read('paralanguage') }
}

function markedTag(marked: string, offset: number, tokens: Set<string>, allowPause: boolean) {
  if (marked.startsWith('<#', offset)) {
    pausePattern.lastIndex = offset
    const pause = pausePattern.exec(marked)
    const seconds = Number(pause?.[1])
    if (pause && seconds >= 0.01 && seconds <= 99.99) {
      return { token: pause[0], error: allowPause ? undefined : `停顿未声明：${JSON.stringify(pause[0].slice(0, 32))}。请删除该停顿，或在当前 TTS 标签库单独添加一行「<#x#> 描述」。` }
    }
    const token = pause?.[0] ?? (marked.slice(offset, offset + 32).match(/^<#[^<>\r\n]*?(?:#>|>|$)/)?.[0] || '<#')
    return { token, error: `无效停顿 ${JSON.stringify(token.slice(0, 32))}。请改为「<#0.5#>」这样的格式（0.01–99.99 秒，最多两位小数），或删除该停顿。` }
  }
  if (marked[offset] === '[' || marked[offset] === '(') {
    const token = tagPattern.exec(marked.slice(offset, offset + 82))?.[0]
    if (token) return { token, error: tokens.has(token) ? undefined : `未声明标签「${token}」。请删除它或改用当前 TTS 标签库中声明的完整标签（包括括号）；若它是正文，请原样保留。` }
  }
}

function checkMarked(p: Provider, text: string, marked: string) {
  const { tokens, allowPause } = library(p.tagLibrary ?? '')
  if (typeof marked !== 'string') throw new Error('语音标记字段 marked 无效。请返回完整原文字符串，仅插入已声明的标签。')
  if (!tokens.size && !allowPause) throw new Error(`当前 TTS 未配置语音标签。请在标签库中添加至少一行${declarationHelp}。`)
  if (marked === text) return
  const extra = marked.length - text.length
  // 原文已有的标签形状也可能是本次插入。保留两种对齐路径；同一位置只需保留插入次数最少的路径。
  const pending = new Map<number, Map<number, number>>([[0, new Map([[0, 0]])]])
  const reach = (j: number, i: number, count: number) => {
    const cursors = pending.get(j)
    if (!cursors) pending.set(j, new Map([[i, count]]))
    else if (count < (cursors.get(i) ?? Infinity)) cursors.set(i, count)
  }
  let failure: { offset: number; message: string; specific: boolean } | undefined
  const fail = (offset: number, message: string, specific = false) => {
    if (!failure || offset > failure.offset || (offset === failure.offset && specific && !failure.specific)) {
      failure = { offset, message, specific }
    }
  }
  for (let j = 0; j <= marked.length && pending.size;) {
    const cursors = pending.get(j)
    pending.delete(j)
    const cp = marked.codePointAt(j)
    const size = cp !== undefined && cp > 0xffff ? 2 : 1
    if (cursors) {
      const tag = markedTag(marked, j, tokens, allowPause)
      for (const [i, count] of cursors) {
        if (i === text.length && j === marked.length) return
        if (tag && !tag.error && j - i + tag.token.length <= extra) {
          if (count < maxTags) reach(j + tag.token.length, i, count + 1)
          else fail(i, `一段原文最多插入 ${maxTags} 个标签（含停顿），请减少标记。`, true)
        } else if (tag?.error && j - i < extra && !text.startsWith(tag.token, i)) {
          let shared = 0
          while (shared < tag.token.length && tag.token[shared] === text[i + shared]) shared++
          fail(i + shared, tag.error, true)
        }
        const expected = text.codePointAt(i)
        if (cp !== undefined && cp === expected) reach(j + size, i + size, count)
        else {
          const show = (value: number | undefined) => value === undefined ? '文本末尾' : JSON.stringify(String.fromCodePoint(value))
          fail(i, `marked 改动了原文（原文位置 ${i + 1} 应为 ${show(expected)}，返回了 ${show(cp)}）。请逐字复制 text，只插入已声明的标签。`)
        }
      }
    }
    j += size
  }
  throw new Error(`语音标记：${failure?.message ?? 'marked 改动了原文。请逐字复制 text，只插入已声明的标签。'}`)
}

export function checkDirection(p: Provider, text: string, d: Direction) {
  checkMarked(p, text, d.marked)
  readDirectionFields(p, d, false)
}

export function directionFromModel(p: Provider, text: string, d: Pick<Direction, 'marked'> & ModelFields) {
  checkMarked(p, text, d.marked)
  return { marked: d.marked, ...readDirectionFields(p, d, true) }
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
