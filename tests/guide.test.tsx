import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { parseChapters } from '../src/main/novel/import'
import { makeBook } from '../src/main/novel/project'
import { ChapterGuide, chapterSample } from '../src/renderer/src/workspace/ChapterGuide'
import { GuideDialog } from '../src/renderer/src/workspace/GuideDialog'

describe('新手教程与分章示例', () => {
  it('教程有具名的对话框入口，分章说明展示同一份可填入的示例', () => {
    const trigger = renderToStaticMarkup(<GuideDialog />)
    const guide = renderToStaticMarkup(<ChapterGuide />)
    expect(trigger).toContain('aria-haspopup="dialog"')
    expect(trigger).toContain('新手教程')
    expect(guide).toContain(chapterSample)
    expect(guide).toContain('空行和 <code>---</code> 不分章')
  })

  it('示例在导入预览与作品中都恰好分成两章，章节标题不作为台词', () => {
    const titles = ['第一章 雾港来信', '第二章 最后一班渡轮']
    const parsed = parseChapters(chapterSample)
    const book = makeBook('分章示例', chapterSample)
    expect(parsed.map(ch => ch.title)).toEqual(titles)
    expect(book.chapters.map(ch => ch.title)).toEqual(titles)
    expect(book.chapters[0].segments.map(line => line.text)).toEqual([
      '海雾漫过旧码头。林澈拾起一封信，说：', '“这封信是明天寄出的。”'
    ])
  })

  it('核对手册列出的中文、英文、栏目标题和常见非分隔符', () => {
    const headings = ['序章', '第一章 雾港来信', '第12回', '正文 第２卷', 'Chapter 1', 'Part IV', '尾声', '番外：雨夜']
    const preface = '作者的话\r\n\r\n---\r\n# 第一章\r\n'
    const chapters = parseChapters(preface + headings.map(title => `${title}\r\n有一段正文。`).join('\r\n\r\n'))
    expect(chapters.map(ch => ch.title)).toEqual(['前言', ...headings])
    expect(chapters[0].text).toBe('作者的话\n\n---\n# 第一章')
    expect(parseChapters('# 第一章\n第一段。\n\n---\n第二段。')).toEqual([
      { title: '正文', text: '# 第一章\n第一段。\n\n---\n第二段。' }
    ])
  })
})
