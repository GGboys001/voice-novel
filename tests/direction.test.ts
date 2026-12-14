import { describe, expect, it } from 'vitest'
import { checkDirection, directionFromModel, directionTagRules, validateLibrary } from '../src/shared/direction'
import { newProvider } from '../src/shared/providers'

const tagLibrary = '(laugh) 轻笑\n[低声] 压低声音'
const provider = { ...newProvider('tts'), tagLibrary }
const direction = (marked: string) => ({ marked, tone: '低声', emotion: '', paralanguage: 'laugh', signature: '' })

describe('语音标签括号格式', () => {
  it('支持混用两种括号，保留正文中的括号和 Unicode 字符', () => {
    const text = '(幕间) [正文] 🌙 她笑了。'
    expect(() => checkDirection(provider, text, direction(`(laugh)[低声]${text}`))).not.toThrow()
    expect(() => checkDirection(provider, '(laugh)原文', direction('(laugh)(laugh)原文'))).not.toThrow()
  })

  it('拒绝擅自替换括号、未声明标签、正文改动及带括号的独立字段', () => {
    for (const tag of ['[laugh]', '(低声)', '(sigh)']) {
      expect(() => checkDirection(provider, '她笑了。', direction(`${tag}她笑了。`))).toThrow(`未声明标签「${tag}」`)
    }
    expect(() => checkDirection(provider, '她笑了。', direction('(laugh)她哭了。'))).toThrow('改动了原文')
    expect(() => checkDirection(provider, '她笑了。', { ...direction('她笑了。'), paralanguage: '(laugh)' })).toThrow('字段 paralanguage 无效')
  })

  it('支持包含 Markdown 说明和参数列表的圆括号标签库', () => {
    const library = '> 标签必须半角小写。\n\n## 拟声标签\n\n```\n(laughs) 笑声\n(clear-throat) 清嗓子\n```\n\n## 停顿\n\n```\n<#x#> 插入停顿\n```\n\n## 情绪参数\n\n```\nhappy 高兴\nsad 悲伤\n```'
    const markdownProvider = { ...provider, tagLibrary: library }
    expect(() => validateLibrary(library)).not.toThrow()
    expect(directionTagRules(library)).toEqual({
      allowedTokens: ['(laughs)', '(clear-throat)'], allowedFieldNames: ['laughs', 'clear-throat'], allowPause: true
    })
    const d = { marked: '(laughs)你好<#0.50#>。', tone: '', emotion: '', paralanguage: '', signature: '' }
    expect(() => checkDirection(markdownProvider, '你好。', d)).not.toThrow()
    expect(() => checkDirection(markdownProvider, '你好。', { ...d, marked: '(happy)你好。' })).toThrow('未声明标签「(happy)」')
    expect(() => checkDirection(markdownProvider, '你好。', { ...d, marked: 'happy你好。' })).toThrow('改动了原文')
  })

  it('支持纯圆括号标签库，以及不同括号的同名标签', () => {
    expect(() => validateLibrary('(laugh) 笑声')).not.toThrow()
    const sameNameProvider = { ...provider, tagLibrary: '(laugh) 笑声\n[laugh] 笑声' }
    expect(() => checkDirection(sameNameProvider, '你好。', { ...direction('(laugh)[laugh]你好。'), tone: '' })).not.toThrow()
  })

  it('拒绝不成对、缺说明或重复的圆括号声明', () => {
    for (const invalid of ['(laugh] 轻笑', '(laugh)', '( laugh) 轻笑', '(laugh) 轻笑\n(laugh) 另一个说明']) {
      expect(() => validateLibrary(invalid)).toThrow()
    }
  })
})

describe('MiniMax 停顿与原文对齐', () => {
  const pauseOnly = { ...provider, tagLibrary: '## 停顿\r\n```\r\n  <#x#>\t停顿秒数\r\n```' }
  const plain = (marked: string) => ({ marked, tone: '', emotion: '', paralanguage: '', signature: '' })

  it('支持纯停顿库，并原样保留有效数字写法和插入位置', () => {
    const marked = '<#0.01#>你<#1#>好<#0.50#>。<#99.99#>'
    expect(() => validateLibrary(pauseOnly.tagLibrary)).not.toThrow()
    expect(() => checkDirection(pauseOnly, '你好。', plain(marked))).not.toThrow()
    expect(directionFromModel(pauseOnly, '你好。', plain(marked)).marked).toBe(marked)
  })

  it.each(['说明可插入 <#x#> 停顿', '> <#x#> 引用', '- <#x#> 列表', '`<#x#>` 是语法', '<#x#>', '<#x#>无分隔', '<#0.5#> 数字示例'])
    ('不会把非逐行声明当成授权：%s', row => {
      // 先读启用了停顿的库，确认权限不会被其它配置复用。
      expect(directionTagRules(pauseOnly.tagLibrary).allowPause).toBe(true)
      const other = { ...provider, tagLibrary: `${tagLibrary}\n${row}` }
      expect(directionTagRules(other.tagLibrary).allowPause).toBe(false)
      expect(() => checkDirection(other, '你好。', plain('你好<#0.5#>。'))).toThrow('停顿未声明')
    })

  it('不允许利用普通标签嵌入停顿，停顿也不成为独立字段的值', () => {
    expect(() => validateLibrary('[<#0.5#>] 假装普通标签')).toThrow('单独写一行')
    expect(() => validateLibrary('<#x#> 停顿\n<#x#> 重复')).toThrow('标签重复')
    for (const emotion of ['x', '<#0.5#>']) {
      expect(() => directionFromModel({ ...pauseOnly, tagMode: 'fields' }, '你', { ...plain('你'), emotion })).toThrow('字段 emotion 无效')
    }
  })

  it.each(['<#0#>', '<#0.00#>', '<#0.001#>', '<#99.999#>', '<#100#>', '<#-0.5#>', '<#+0.5#>', '<#.5#>', '<#1.#>', '<#1e0#>', '<# 0.5 #>', '<#0.5秒#>', '<#x#>', '<##>', '<#0.5>'])
    ('拒绝非法停顿并给出纠正范围：%s', tag => {
      expect(() => checkDirection(pauseOnly, '你好。', plain(`你${tag}好。`))).toThrow(/无效停顿.*0.01–99.99/)
    })

  it('保留原文中的标签形状、未授权停顿、CRLF 和 Unicode，不能以归一化掩盖修改', () => {
    const text = '「🌙」e\u0301\r\n(laugh) (正文) <#0.5#> <#x#>  你好。'
    expect(() => checkDirection(provider, text, plain(`[低声]${text}`))).not.toThrow()
    for (const mutation of [text.normalize(), text.replace('\r\n', '\n'), text.replace('  ', ' '), text.replace('(laugh) ', ''), text.replace('你好。', '您好。'), `${text} `]) {
      expect(() => checkDirection(provider, text, plain(mutation))).toThrow(/改动了原文/)
    }
    expect(() => checkDirection(provider, '🌙', plain('\uD83C[低声]\uDF19'))).toThrow('改动了原文')
  })

  it('即使插入标签和原文有相同开头，也只接受能逐字还原的对齐', () => {
    expect(() => checkDirection(provider, '(laugh)原文', plain('(laugh)(lau[低声]gh)原文'))).not.toThrow()
    expect(() => checkDirection(provider, '(launch)原文', plain('(laugh)(lau[低声]gh)原文'))).toThrow()
    expect(() => checkDirection(provider, '(laugh)原文', plain('(happy)(laugh)原文'))).toThrow('未声明标签「(happy)」')
  })

  it('普通标签和停顿共用现有的 64 个插入上限，原文自含的标签不计数', () => {
    const mixed = { ...provider, tagLibrary: `${tagLibrary}\n<#x#> 停顿` }
    const text = '(laugh)你好。'
    const marked = `${'<#1#>'.repeat(63)}[低声]${text}`
    expect(() => checkDirection(mixed, text, plain(marked))).not.toThrow()
    expect(() => checkDirection(mixed, text, plain(`<#1#>${marked}`))).toThrow('最多插入 64 个标签')
  })
})

describe('独立字段', () => {
  const p = { ...provider, tagLibrary: `${tagLibrary}\nhappy 普通情绪说明\nwhisper 普通音效说明` }

  it('仅清理新生成的行内字段，保留既有合法字段以兼容自定义占位符', () => {
    expect(directionFromModel(p, '你好。', { marked: '(laugh)你好。', tone: '低声', emotion: 'happy', paralanguage: ['whisper'] }))
      .toEqual({ marked: '(laugh)你好。', tone: '低声', emotion: '', paralanguage: '' })
    expect(directionFromModel(p, '你好。', { marked: '你好。' })).toMatchObject({ tone: '', emotion: '', paralanguage: '' })
    expect(() => checkDirection(p, '你好。', { ...direction('你好。'), emotion: 'happy' })).toThrow('字段 emotion 无效')
    expect(() => directionFromModel(p, '你好。', { marked: '(whisper)你好。', emotion: 'happy' })).toThrow('未声明标签「(whisper)」')
  })

  it('字段模式拒绝无声明、带括号、非字符串或缺失的字段', () => {
    const fieldsProvider = { ...p, tagMode: 'fields' as const }
    const valid = direction('(laugh)你好。')
    expect(directionFromModel(fieldsProvider, '你好。', valid)).toMatchObject({ tone: '低声', paralanguage: 'laugh' })
    expect(() => directionFromModel(fieldsProvider, '你好。', { ...valid, emotion: 'happy' })).toThrow(/字段 emotion 无效.*happy/)
    expect(() => directionFromModel(fieldsProvider, '你好。', { ...valid, tone: '[低声]' })).toThrow(/字段 tone 无效.*不带括号/)
    expect(() => directionFromModel(fieldsProvider, '你好。', { ...valid, paralanguage: null })).toThrow('字段 paralanguage 无效：缺失或不是字符串')
    expect(() => directionFromModel(fieldsProvider, '你好。', { ...valid, tone: undefined })).toThrow('字段 tone 无效：缺失或不是字符串')
  })
})
