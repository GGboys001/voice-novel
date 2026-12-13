import { describe, expect, it } from 'vitest'
import { applyLabels, batches } from '../src/main/novel/analyze'
import { decodeText, parseChapters } from '../src/main/novel/import'
import { editLine, makeBook, mergeRole, setRole } from '../src/main/novel/project'
import { segment } from '../src/main/novel/segment'
import type { Role } from '../src/shared/types'

describe('文本解码与分章', () => {
  it('支持 UTF-8 与 GB18030 解码', () => {
    const utf8 = Buffer.from('第一章 潮汐邮局\n海雾漫过旧码头。', 'utf8')
    expect(decodeText(utf8)).toContain('潮汐邮局')

    // GB18030 / GBK bytes for "你好" (0xC4 0xE3 0xBA 0xC3)
    const gb = Uint8Array.from([0xc4, 0xe3, 0xba, 0xc3])
    expect(decodeText(gb)).toBe('你好')
  })

  it('识别中文章节、序章/尾声和英文 Chapter，无标题时按单章处理', () => {
    const text = [
      '序章 雨夜',
      '雨一直下。',
      '第一章 雾港来信',
      '灯塔亮了起来。',
      'Chapter 2 Farewell',
      'The ferry departed.',
      '尾声',
      '天亮了。'
    ].join('\n')

    const chapters = parseChapters(text)
    expect(chapters.map(c => c.title)).toEqual([
      '序章 雨夜',
      '第一章 雾港来信',
      'Chapter 2 Farewell',
      '尾声'
    ])

    const single = parseChapters('这是一段没有章节标题的短篇正文。')
    expect(single).toHaveLength(1)
    expect(single[0].title).toBe('正文')
  })
})

describe('分句与引号拆分', () => {
  it('按原文顺序拆分混合旁白与对话，保留英文缩写撇号', () => {
    const lines = segment('林澈说：“Don\'t go yet.”然后关上了门。')
    expect(lines.map(l => l.text)).toEqual([
      '林澈说：',
      '“Don\'t go yet.”',
      '然后关上了门。'
    ])
    expect(lines.every(l => l.roleId === '' && !l.locked)).toBe(true)
  })

  it('长段落在句末或停顿处切分且不拆断代理对', () => {
    const long = `${'海风吹过灯塔，浪花拍打着石阶。'.repeat(20)}😀`
    const lines = segment(long)
    expect(lines.length).toBeGreaterThan(1)
    expect(lines.map(l => l.source).join('')).toBe(long)
    for (const l of lines) {
      expect(l.text.length).toBeLessThanOrEqual(242)
    }
  })
})

describe('角色标注、别名与人工校对保护', () => {
  it('跨章别名映射、漏标/重复冲突标为待确认，且不覆盖已锁定行', () => {
    const roles: Role[] = [
      { id: 'narrator', name: '旁白', aliases: [], voiceId: '', color: 0 },
      { id: 'r1', name: '林澈', aliases: ['阿澈'], voiceId: '', color: 1 }
    ]
    const lines = segment('夜色渐深。\n“走吧。”\n“等一下。”\n“再等等。”')
    lines[3].roleId = 'r1'
    lines[3].locked = true

    applyLabels(roles, lines, [
      { id: lines[0].id, speaker: 'narrator' },
      { id: lines[1].id, speaker: '阿澈' },
      // 同一 id 冲突标注应标为待确认
      { id: lines[2].id, speaker: '沈遥' },
      { id: lines[2].id, speaker: '老周' },
      // 尝试覆盖已锁定行应被忽略
      { id: lines[3].id, speaker: '旁白' }
    ])

    expect(lines[0].roleId).toBe('narrator')
    expect(lines[1].roleId).toBe('r1')
    expect(lines[2].roleId).toBe('')
    expect(lines[3].roleId).toBe('r1')
  })

  it('支持角色编辑、合并、台词拆分与向后合并，并禁止重命名旁白', () => {
    const book = makeBook('测试小说', '第一章 开始\n旁白第一句。旁白第二句。')
    expect(() =>
      setRole(book, { id: 'narrator', name: '解说', aliases: [], voiceId: '', color: 0 })
    ).toThrow('旁白不可重命名')

    const r1: Role = { id: 'r1', name: '林澈', aliases: [], voiceId: '', color: 1 }
    const r2: Role = { id: 'r2', name: '阿澈', aliases: [], voiceId: '', color: 2 }
    setRole(book, r1)
    setRole(book, r2)

    const seg = book.chapters[0].segments[0]
    editLine(book, { type: 'line', id: seg.id, roleId: 'r2', text: seg.text, splitAt: 6 })
    expect(book.chapters[0].segments).toHaveLength(2)
    expect(book.chapters[0].segments[0].text).toBe('旁白第一句。')
    expect(book.chapters[0].segments[1].text).toBe('旁白第二句。')

    mergeRole(book, 'r2', 'r1')
    expect(book.roles.some(r => r.id === 'r2')).toBe(false)
    expect(book.roles.find(r => r.id === 'r1')?.aliases).toContain('阿澈')
    expect(book.chapters[0].segments[0].roleId).toBe('r1')

    editLine(book, {
      type: 'line',
      id: book.chapters[0].segments[0].id,
      roleId: 'r1',
      text: book.chapters[0].segments[0].text,
      mergeNext: true
    })
    expect(book.chapters[0].segments).toHaveLength(1)
    expect(book.chapters[0].segments[0].text).toBe('旁白第一句。旁白第二句。')
  })

  it('batches 按数量和字数上限合理切分批次', () => {
    const lines = Array.from({ length: 40 }, (_, i) => ({
      id: `s${i}`,
      source: '短句。',
      text: '短句。',
      roleId: '',
      locked: false
    }))
    const grouped = batches(lines)
    expect(grouped).toHaveLength(2)
    expect(grouped[0]).toHaveLength(32)
    expect(grouped[1]).toHaveLength(8)
  })
})

it('嵌套引号保留同一段对话，硬切长行时将跨界的代理对完整移到下一句', () => {
  const lines = segment('他说：「她说『再见』。」窗外下雨了。\r\n' + '甲'.repeat(239) + '\u{20000}乙丙')
  expect(lines.map(line => line.text)).toEqual([
    '他说：', '「她说『再见』。」', '窗外下雨了。', '甲'.repeat(239), '\u{20000}乙丙'
  ])
})

it('分析批次恰好容纳 4000 字，超出一字另起一批', () => {
  const lines = segment([...Array(20).fill('甲'.repeat(200)), '乙'].join('\n'))
  expect(batches(lines)).toEqual([lines.slice(0, 20), [lines[20]]])
})

it('跨章使用角色原名和别名不重复建角', () => {
  const book = makeBook('雨夜', '第一章 初见\n“你好。”\n第二章 重逢\n“又见面了。”')
  const [first, second] = book.chapters
  applyLabels(book.roles, first.segments, [{ id: first.segments[0].id, speaker: '林澈' }])
  const lin = book.roles.find(role => role.name === '林澈')!
  setRole(book, { ...lin, aliases: ['阿澈'] })
  applyLabels(book.roles, second.segments, [{ id: second.segments[0].id, speaker: '阿澈' }])
  expect(second.segments[0].roleId).toBe(lin.id)
  expect(book.roles).toHaveLength(2)
})
