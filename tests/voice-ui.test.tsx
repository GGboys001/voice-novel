import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { SettingsPanel } from '../src/renderer/src/settings/SettingsPanel'
import { RolePanel } from '../src/renderer/src/workspace/RolePanel'
import { SegmentList } from '../src/renderer/src/workspace/SegmentList'
import { newProvider } from '../src/shared/providers'
import type { Book, Settings } from '../src/shared/types'

const settings: Settings = {
  llmId: '',
  providers: [
    { ...newProvider('tts'), id: 'tts-a', name: '配置甲', model: 'speech' },
    { ...newProvider('tts'), id: 'tts-b', name: '配置乙', model: 'speech' }
  ],
  voices: [
    { id: 'voice-b', name: '乙音色', providerId: 'tts-b', voiceId: 'same-voice-id', speed: 1 },
    { id: 'voice-a', name: '甲音色', providerId: 'tts-a', voiceId: 'same-voice-id', speed: 1 }
  ]
}

const book: Book = {
  id: 'book', title: '测试作品', chapterId: '', chapters: [],
  roles: [
    { id: 'narrator', name: '旁白', aliases: [], voiceId: 'voice-a', color: 0 },
    { id: 'role', name: '角色', aliases: [], voiceId: 'voice-b', color: 1 },
    { id: 'unbound', name: '待选', aliases: [], voiceId: '', color: 2 }
  ]
}

function options(html: string, label: string) {
  return html.match(new RegExp(`<select[^>]*aria-label="${label}"[^>]*>(.*?)</select>`))?.[1]
}

function noop() {}
async function noopAsync() {}

describe('主页 切分与标注入口', () => {
  it('有标签库时也只显示一个批量入口，待确认台词可单独标注', () => {
    const chapter = { id: 'chapter', title: '第一章', segments: [
      { id: 'pending', text: '“是谁？”', source: '“是谁？”', roleId: '', locked: false },
      { id: 'assigned', text: '“是我。”', source: '“是我。”', roleId: 'role', locked: true }
    ] }
    const configured = { ...settings, providers: settings.providers.map(p => ({ ...p, tagLibrary: '(笑) 轻笑' })) }
    const render = (selectedId: string) => renderToStaticMarkup(<SegmentList
      book={{ ...book, chapterId: chapter.id, chapters: [chapter] }} chapter={chapter} settings={configured}
      selectedId={selectedId} filter="all" busy={false} onFilterChange={noop} onSelect={noop}
      onEditLine={noopAsync} onPlaySegment={noopAsync} onRemoveSegment={noop} onSynthesizeSegment={noopAsync}
      onOpenAnnotate={noop} onOpenExport={noop} onOpenSynthesize={noop} />)
    const html = render('pending')
    expect(html.match(/切分与标注/g)).toHaveLength(1)
    expect(html).not.toMatch(/(?:LLM 标注|>语音标签<)/)
    expect(html).toContain('标注本句')
    expect(render('assigned')).toContain('标注本句')
  })
})

describe('按 TTS 配置显示音色', () => {
  it('音色管理的桌面列表和窄屏下拉只显示选中配置的音色', () => {
    const html = renderToStaticMarkup(<SettingsPanel settings={settings} initialTab="voices"
      onChange={noopAsync} onClose={noop} onPlay={noop} />)
    expect(html).toContain('甲音色')
    expect(html).not.toContain('乙音色')
    expect(options(html, '切换音色')).toContain('value="voice-a" selected=""')
  })

  it('已绑定角色默认显示所属配置的音色，未绑定角色需先选择 TTS', () => {
    const html = renderToStaticMarkup(<RolePanel book={book} settings={settings} busy={false}
      onSaveRole={noopAsync} onMergeRole={noopAsync} onPreviewVoice={noopAsync} onOpenVoiceSettings={noop} />)
    expect(options(html, '旁白的音色')).toContain('value="voice-a" selected=""')
    expect(options(html, '旁白的音色')).not.toContain('voice-b')
    expect(options(html, '角色的音色')).toContain('value="voice-b" selected=""')
    expect(options(html, '角色的音色')).not.toContain('voice-a')
    expect(options(html, '待选的音色')).toContain('请先选择 TTS 配置')
    expect(options(html, '待选的音色')).not.toContain('same-voice-id')
  })
})
