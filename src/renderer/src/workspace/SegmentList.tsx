import { useEffect, useRef, useState } from 'react'
import {
  ArrowDownToLine,
  Bot,
  ChevronDown,
  CircleAlert,
  Download,
  Lock,
  Play,
  RefreshCw,
  RotateCcw,
  Scissors,
  Sparkles,
  Volume2,
  Wand2
} from 'lucide-react'
import type { Book, Chapter, Provider, Role, Segment, Settings } from '../../../shared/types'
import { resolveVoice } from '../../../shared/audio'
import { DirectionPreview } from './DirectionPreview'
import { PENDING_COLOR, roleColor } from './colors'

export type SegmentFilter = 'all' | 'pending' | 'failed' | 'unvoiced'

interface SegmentListProps {
  book: Book
  chapter: Chapter
  filter: SegmentFilter
  selectedId: string
  busy: boolean
  onFilterChange: (f: SegmentFilter) => void
  onSelect: (id: string) => void
  onEditLine: (cmd: {
    id: string
    roleId: string
    text: string
    splitAt?: number
    mergeNext?: boolean
  }) => Promise<void>
  onPlaySegment: (seg: Segment) => Promise<void>
  onSynthesizeSegment: (seg: Segment) => Promise<void>
  settings: Settings
  onOpenDirect: (segmentId?: string) => void
  onOpenAnalyze: () => void
  onOpenSynthesize: () => void
  onOpenExport: () => void
}

interface SegmentRowProps {
  seg: Segment
  index: number
  isLast: boolean
  roles: Role[]
  selected: boolean
  busy: boolean
  onSelect: () => void
  onEdit: (cmd: {
    id: string
    roleId: string
    text: string
    splitAt?: number
    mergeNext?: boolean
  }) => Promise<void>
  onPlay: () => Promise<void>
  onSynthesize: () => Promise<void>
  provider?: Provider
  onDirect: () => void
}

function SegmentRow({
  provider,
  onDirect,
  seg,
  index,
  isLast,
  roles,
  selected,
  busy,
  onSelect,
  onEdit,
  onPlay,
  onSynthesize
}: SegmentRowProps) {
  const [text, setText] = useState(seg.text)
  const textRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    setText(seg.text)
  }, [seg.id, seg.text])

  const role = roles.find(r => r.id === seg.roleId)
  const palette = role ? roleColor(role.color) : PENDING_COLOR
  const dirty = text.trim() !== seg.text
  const editedFromSource = seg.text !== seg.source

  async function commitText() {
    const trimmed = text.trim()
    if (!trimmed) {
      setText(seg.text)
      return
    }
    if (trimmed !== seg.text) {
      await onEdit({ id: seg.id, roleId: seg.roleId, text: trimmed })
    }
  }

  async function handleSplit() {
    const pos = textRef.current?.selectionStart ?? 0
    if (pos <= 0 || pos >= seg.text.length) return
    await onEdit({ id: seg.id, roleId: seg.roleId, text: seg.text, splitAt: pos })
  }

  return (
    <article
      className={`vn-seg-card${selected ? ' is-selected' : ''}`}
      style={{ '--seg-accent': palette.accent } as React.CSSProperties}
      onClick={onSelect}
    >
      <div className="vn-seg-row">
        <span className="vn-seg-index">{String(index + 1).padStart(2, '0')}</span>

        <div
          className="vn-speaker-pill"
          style={{
            background: palette.bg,
            color: palette.fg,
            borderColor: palette.border
          }}
          onClick={e => e.stopPropagation()}
        >
          <span className="vn-role-dot" style={{ background: palette.accent }} />
          <select
            aria-label={`第 ${index + 1} 句说话人`}
            value={seg.roleId}
            disabled={busy}
            onChange={e =>
              void onEdit({
                id: seg.id,
                roleId: e.target.value,
                text: text.trim() || seg.text
              })
            }
          >
            <option value="">待确认</option>
            {roles.map(r => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
          <ChevronDown size={13} className="vn-speaker-chevron" aria-hidden="true" />
        </div>

        <div className="vn-seg-content">
          {selected ? (
            <textarea
              ref={textRef}
              className="vn-seg-text"
              aria-label={`第 ${index + 1} 句朗读文本`}
              rows={Math.max(1, Math.min(4, Math.ceil(text.length / 40)))}
              value={text}
              disabled={busy}
              onClick={e => e.stopPropagation()}
              onChange={e => setText(e.target.value)}
              onBlur={() => void commitText()}
            />
          ) : (
            <p className="vn-seg-prose">{seg.text}</p>
          )}

          {provider?.tagLibrary?.trim() && !dirty && (
            <DirectionPreview provider={provider} direction={seg.direction} selected={selected} text={seg.text} />
          )}
          {seg.error && (
            <div className="vn-seg-error" role="alert">
              <CircleAlert size={14} />
              <span>{seg.error}</span>
            </div>
          )}
        </div>

        <div className="vn-seg-actions" onClick={e => e.stopPropagation()}>
          {seg.audio && (
            <button
              type="button"
              className="vn-btn vn-btn-soft vn-btn-sm"
              onClick={() => void onPlay()}
              title="播放本句音频"
            >
              <Play size={13} />
              {seg.duration ? `${seg.duration.toFixed(1)}s` : '播放'}
            </button>
          )}
          <button
            type="button"
            className="vn-btn vn-btn-ghost vn-btn-sm"
            disabled={busy}
            onClick={() => void onSynthesize()}
            title={seg.audio ? '重新合成这一句' : '合成这一句'}
            aria-label={seg.audio ? '重做本句配音' : '合成这一句'}
          >
            {seg.audio ? <RefreshCw size={13} /> : <Volume2 size={13} />}
            {!seg.audio && '配音'}
          </button>
        </div>
      </div>

      {selected && (
        <div className="vn-seg-foot" onClick={e => e.stopPropagation()}>
          <span>{seg.text.length} 字</span>
          {seg.locked && (
            <span
              title="已人工校对，重新分析时不会被覆盖"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}
            >
              <Lock size={12} />
              已锁定
            </span>
          )}
          <span style={{ flex: 1 }} />
          {provider?.tagLibrary?.trim() && (
            <button
              type="button"
              className="vn-btn vn-btn-sm"
              disabled={busy || dirty}
              onClick={onDirect}
              title="让 LLM 按本角色音色的标签库重新标注这一句"
            >
              <Wand2 size={12} />
              {seg.direction ? '重新标注' : '标注语气'}
            </button>
          )}
          {dirty && (
            <button
              type="button"
              className="vn-btn vn-btn-primary vn-btn-sm"
              disabled={busy}
              onClick={() => void commitText()}
            >
              保存文本
            </button>
          )}
          {editedFromSource && (
            <button
              type="button"
              className="vn-btn vn-btn-sm"
              disabled={busy}
              onClick={() => void onEdit({ id: seg.id, roleId: seg.roleId, text: seg.source })}
              title="恢复为导入时的原文"
            >
              <RotateCcw size={12} />
              还原原文
            </button>
          )}
          <button
            type="button"
            className="vn-btn vn-btn-sm"
            disabled={busy || editedFromSource || dirty}
            onClick={() => void handleSplit()}
            title={
              editedFromSource || dirty
                ? '请先保存并还原原文，再将光标放在拆分位置点击拆分'
                : '将光标放到文本框内拆分位置后点击'
            }
          >
            <Scissors size={12} />
            拆分
          </button>
          {!isLast && (
            <button
              type="button"
              className="vn-btn vn-btn-sm"
              disabled={busy || dirty}
              onClick={() =>
                void onEdit({ id: seg.id, roleId: seg.roleId, text: seg.text, mergeNext: true })
              }
              title="与下一句合并为一条台词"
            >
              <ArrowDownToLine size={12} />
              合并下句
            </button>
          )}
        </div>
      )}
    </article>
  )
}

export function SegmentList({
  book,
  chapter,
  filter,
  selectedId,
  busy,
  onFilterChange,
  onSelect,
  onEditLine,
  onPlaySegment,
  onSynthesizeSegment,
  settings,
  onOpenDirect,
  onOpenAnalyze,
  onOpenSynthesize,
  onOpenExport
}: SegmentListProps) {
  const ttsFor = (roleId: string) =>
    resolveVoice(book, settings, { id: '', source: '', text: '', roleId, locked: false })?.provider
  const libraries = [...new Set(book.roles.map(r => ttsFor(r.id)).filter(p => p?.tagLibrary?.trim()).map(p => p!.name))]
  const pendingCount = chapter.segments.filter(s => !s.roleId).length
  const failedCount = chapter.segments.filter(s => !!s.error).length
  const unvoicedCount = chapter.segments.filter(s => !s.audio).length

  const filtered = chapter.segments
    .map((seg, idx) => ({ seg, idx }))
    .filter(({ seg }) => {
      if (filter === 'pending') return !seg.roleId
      if (filter === 'failed') return !!seg.error
      if (filter === 'unvoiced') return !seg.audio
      return true
    })

  return (
    <section className="vn-pane" aria-label="台词校对">
      <div className="vn-pane-head">
        <h2>{chapter.title}</h2>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="vn-btn vn-btn-soft vn-btn-sm"
            disabled={busy}
            onClick={onOpenAnalyze}
          >
            <Bot size={14} />
            LLM 标注
          </button>
          {libraries.length > 0 && (
            <button
              type="button"
              className="vn-btn vn-btn-sm"
              disabled={busy}
              onClick={() => onOpenDirect()}
              title={`按标签库标注语气、情绪和副语言：${libraries.join('、')}`}
            >
              <Wand2 size={14} />
              语音标签
            </button>
          )}
          <button
            type="button"
            className="vn-btn vn-btn-primary vn-btn-sm"
            disabled={busy}
            onClick={onOpenSynthesize}
          >
            <Sparkles size={14} />
            批量配音
          </button>
          <button
            type="button"
            className="vn-btn vn-btn-sm"
            disabled={busy}
            onClick={onOpenExport}
          >
            <Download size={14} />
            导出音频
          </button>
        </div>
      </div>

      <div className="vn-toolbar">
        <div className="vn-filter-group" role="group" aria-label="筛选台词">
          <button
            type="button"
            className="vn-filter-btn"
            aria-pressed={filter === 'all'}
            onClick={() => onFilterChange('all')}
          >
            全部 {chapter.segments.length}
          </button>
          <button
            type="button"
            className="vn-filter-btn"
            aria-pressed={filter === 'pending'}
            onClick={() => onFilterChange('pending')}
          >
            待确认 {pendingCount}
          </button>
          <button
            type="button"
            className="vn-filter-btn"
            aria-pressed={filter === 'failed'}
            onClick={() => onFilterChange('failed')}
          >
            异常 {failedCount}
          </button>
          <button
            type="button"
            className="vn-filter-btn"
            aria-pressed={filter === 'unvoiced'}
            onClick={() => onFilterChange('unvoiced')}
          >
            未配音 {unvoicedCount}
          </button>
        </div>
        <span style={{ fontSize: 12, color: 'var(--text-muted)', marginLeft: 'auto' }}>
          点击任意台词可编辑文本、拆分或合并
        </span>
      </div>

      <div className="vn-pane-body">
        {filtered.length === 0 ? (
          <div className="vn-empty-state">
            <strong>当前筛选条件下没有台词</strong>
            <span>可以切换上方筛选条件查看本章全部台词。</span>
          </div>
        ) : (
          <div className="vn-segment-list">
            {filtered.map(({ seg, idx }) => (
              <SegmentRow
                key={seg.id}
                seg={seg}
                index={idx}
                isLast={idx === chapter.segments.length - 1}
                roles={book.roles}
                selected={seg.id === selectedId}
                busy={busy}
                provider={seg.roleId ? ttsFor(seg.roleId) : undefined}
                onDirect={() => onOpenDirect(seg.id)}
                onSelect={() => onSelect(seg.id)}
                onEdit={onEditLine}
                onPlay={() => onPlaySegment(seg)}
                onSynthesize={() => onSynthesizeSegment(seg)}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  )
}
