import { BookOpen, CircleAlert, CheckCircle2, HelpCircle, Trash2 } from 'lucide-react'
import type { Book, Chapter } from '../../../shared/types'

interface ChapterSidebarProps {
  book: Book
  busy: boolean
  onSelectChapter: (id: string) => void
  onRemoveChapter: (chapter: Chapter) => void
}

export function ChapterSidebar({ book, busy, onSelectChapter, onRemoveChapter }: ChapterSidebarProps) {
  const totalSegments = book.chapters.reduce((sum, ch) => sum + ch.segments.length, 0)
  const readySegments = book.chapters.reduce(
    (sum, ch) => sum + ch.segments.filter(s => !!s.audio).length,
    0
  )
  const onlyChapter = book.chapters.length === 1

  return (
    <section className="vn-pane vn-pane-side" aria-label="章节与进度">
      <div className="vn-pane-head">
        <h2>
          <BookOpen size={16} />
          章节目录
        </h2>
        <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
          {readySegments}/{totalSegments} 句已配音
        </span>
      </div>
      <div className="vn-pane-body">
        <div className="vn-chapter-list" role="list">
          {book.chapters.map((ch, idx) => {
            const total = ch.segments.length
            const ready = ch.segments.filter(s => !!s.audio).length
            const pending = ch.segments.filter(s => !s.roleId).length
            const failed = ch.segments.filter(s => !!s.error).length
            const pct = total ? Math.round((ready / total) * 100) : 0
            const active = ch.id === book.chapterId
            return (
              <div key={ch.id} role="listitem" className="vn-chapter-row">
                <button
                  type="button"
                  className="vn-chapter-item"
                  aria-current={active ? 'true' : undefined}
                  onClick={() => onSelectChapter(ch.id)}
                >
                  <span className="vn-chapter-title" title={ch.title}>
                    {idx + 1}. {ch.title}
                  </span>
                  <div className="vn-progress-track" aria-hidden="true">
                    <div className="vn-progress-fill" style={{ width: `${pct}%` }} />
                  </div>
                  <div className="vn-chapter-meta">
                    <span>
                      {ready}/{total} 句
                    </span>
                    {ready === total && total > 0 && (
                      <span className="vn-pill vn-pill-ok">
                        <CheckCircle2 size={11} />
                        完成
                      </span>
                    )}
                    {pending > 0 && (
                      <span className="vn-pill vn-pill-warn">
                        <HelpCircle size={11} />
                        待确认 {pending}
                      </span>
                    )}
                    {failed > 0 && (
                      <span className="vn-pill vn-pill-danger">
                        <CircleAlert size={11} />
                        异常 {failed}
                      </span>
                    )}
                  </div>
                </button>
                <button type="button" className="vn-icon-btn vn-delete-trigger" disabled={busy || onlyChapter}
                  aria-label={`删除章节 ${ch.title}`} title={onlyChapter ? '作品至少保留一章；可在顶部删除整个作品' : '删除此章'}
                  onClick={() => onRemoveChapter(ch)}>
                  <Trash2 size={14} />
                </button>
              </div>
            )
          })}
        </div>
      </div>
    </section>
  )
}
