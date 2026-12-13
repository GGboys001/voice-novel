import type { ParsedChapter } from '../../shared/types'

export function decodeText(data: Uint8Array): string {
  for (const encoding of ['utf-8', 'gb18030']) {
    try {
      return new TextDecoder(encoding, { fatal: true }).decode(data)
    } catch { /* UTF-8 不合法时再尝试 GB18030（兼容 GBK）。 */ }
  }
  throw new Error('无法解码小说，请使用 UTF-8 或 GB18030 编码的文本文件。')
}

const numbered = /^(?:正文\s*)?第\s*[0-9０-９零〇一二三四五六七八九十百千万亿两壹贰叁肆伍陆柒捌玖拾佰仟]+\s*[章回卷节部篇幕话集]/
const special = /^(?:序|序言|序章|前言|引子|楔子|终章|尾声|后记|番外)(?:$|[\s:：·—（(\-\d一二三四五六七八九十])/u
const english = /^(?:chapter|part)\s+(?:\d+|[ivxlcdm]+)\b/i

function isTitle(line: string) {
  if (!line || line.length > 100) return false
  return numbered.test(line) || special.test(line) || english.test(line)
}

export function parseChapters(text: string): ParsedChapter[] {
  const source = text.replace(/\r\n?/g, '\n').trim()
  if (!source) return []
  const result: ParsedChapter[] = []
  let title = ''
  let start = 0
  function append(end: number) {
    const content = source.slice(start, end).trim()
    if (content) result.push({ title: title || '前言', text: content })
  }
  for (const match of source.matchAll(/[^\n]+/g)) {
    const line = match[0].trim()
    if (!isTitle(line)) continue
    append(match.index)
    title = line
    start = match.index + match[0].length
  }
  if (title) append(source.length)
  return result.length ? result : [{ title: '正文', text: source }]
}
