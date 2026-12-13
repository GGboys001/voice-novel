import type { Segment } from '../../shared/types'

const quotes = new Map([['“', '”'], ['‘', '’'], ['「', '」'], ['『', '』'], ['"', '"'], ["'", "'"]])
const maxLength = 240

function endOfChunk(text: string, start: number): number {
  if (text.length - start <= maxLength) return text.length
  // 优先在句末切开，然后才是逗号和空格。硬切时不要拆开 UTF-16 代理对。
  const limit = Math.min(start + maxLength, text.length - 2)
  let pause = 0
  for (let i = limit; i > start + maxLength / 2; i--) {
    if (/[。！？!?；;…]/.test(text[i - 1])) return i
    if (!pause && /[，、,：:\s]/.test(text[i - 1])) pause = i
  }
  if (pause) return pause
  return /[\uD800-\uDBFF]/.test(text[limit - 1]) ? limit - 1 : limit
}

export function segment(text: string): Segment[] {
  const result: Segment[] = []
  function emit(part: string) {
    for (let start = 0; start < part.length;) {
      const end = endOfChunk(part, start)
      const source = part.slice(start, end)
      if (source.trim()) {
        result.push({ id: crypto.randomUUID(), source, text: source.trim(), roleId: '', locked: false })
      }
      start = end
    }
  }

  for (const line of text.split(/\r\n?|\n/)) {
    const closing: string[] = []
    let start = 0
    for (let i = 0; i < line.length; i++) {
      const char = line[i]
      if ((char === "'" || char === '’') && /[a-z]/i.test(line[i - 1] ?? '') && /[a-z]/i.test(line[i + 1] ?? '')) continue
      if (char === closing.at(-1)) {
        closing.pop()
        if (!closing.length) {
          emit(line.slice(start, i + 1))
          start = i + 1
        }
      } else if (quotes.has(char)) {
        if (!closing.length) {
          emit(line.slice(start, i))
          start = i
        }
        closing.push(quotes.get(char)!)
      }
    }
    emit(line.slice(start))
  }
  return result
}
