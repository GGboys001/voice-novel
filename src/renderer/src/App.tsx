import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AudioLines,
  CircleAlert,
  FilePlus2,
  Moon,
  Settings2,
  Sun,
  Trash2,
  X
} from 'lucide-react'
import type {
  AnnotationMode,
  Command,
  Preview,
  Segment,
  SettingsChange,
  State,
  Voice
} from '../../shared/types'
import { resolveVoice } from '../../shared/audio'
import { SettingsPanel } from './settings/SettingsPanel'
import { BatchDialog, type BatchMode } from './workspace/BatchDialog'
import { ChapterSidebar } from './workspace/ChapterSidebar'
import { GuideDialog } from './workspace/GuideDialog'
import { ImportDialog } from './workspace/ImportDialog'
import { PlayerBar, type Track } from './workspace/PlayerBar'
import { RemoveDialog } from './workspace/RemoveDialog'
import { RolePanel } from './workspace/RolePanel'
import { SegmentList, type SegmentFilter } from './workspace/SegmentList'

type BatchRequest = { mode: BatchMode; bookId: string; chapterId: string; segmentId?: string; initialAnnotation?: AnnotationMode }

type Removal = {
  command: Extract<Command, { type: 'removeBook' | 'removeChapter' | 'removeSegment' }>
  title: string
  description: string
}

export function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem('vn-theme')
    if (saved === 'light' || saved === 'dark') return saved
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  })
  const [state, setState] = useState<State | null>(null)
  const [selectedId, setSelectedId] = useState('')
  const [filter, setFilter] = useState<SegmentFilter>('all')
  const [track, setTrack] = useState<Track | null>(null)
  const [settingsTab, setSettingsTab] = useState<'llm' | 'tts' | 'voices' | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [batch, setBatch] = useState<BatchRequest | null>(null)
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null)
  const [removal, setRemoval] = useState<Removal | null>(null)
  const objectUrlRef = useRef<string | null>(null)

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('vn-theme', theme)
  }, [theme])

  const refresh = useCallback(async () => {
    const next = await window.studio.state()
    setState(next)
    return next
  }, [])

  useEffect(() => {
    void refresh().catch(err => {
      setNotice({ text: err instanceof Error ? err.message : '加载工作台失败。', error: true })
    })
    const unsubscribe = window.studio.subscribe(() => {
      void refresh()
    })
    return () => {
      unsubscribe()
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
    }
  }, [refresh])

  const book = state?.book ?? null
  const chapter = book?.chapters.find(c => c.id === book.chapterId) ?? book?.chapters[0] ?? null
  const job = state?.job ?? null
  const jobBusy = job?.state === 'running' || job?.state === 'paused'

  useEffect(() => {
    if (!chapter) return
    if (!chapter.segments.some(s => s.id === selectedId)) {
      setSelectedId(chapter.segments[0]?.id ?? '')
    }
  }, [chapter, selectedId])

  const dispatch = useCallback(async (cmd: Command) => {
    setNotice(null)
    try {
      const next = await window.studio.dispatch(cmd)
      setState(next)
      return next
    } catch (err) {
      const text = err instanceof Error ? err.message : '操作失败，请重试。'
      setNotice({ text, error: true })
      throw err
    }
  }, [])

  const playBlob = useCallback((preview: Preview, meta: Omit<Track, 'url'>) => {
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
    const copy = new Uint8Array(preview.bytes.byteLength)
    copy.set(preview.bytes)
    const url = URL.createObjectURL(new Blob([copy], { type: preview.mime }))
    objectUrlRef.current = url
    setTrack({ url, ...meta })
  }, [])

  const playSegment = useCallback(
    async (seg: Segment) => {
      if (!book) return
      setSelectedId(seg.id)
      try {
        const audio = await window.studio.audio(seg.id)
        const role = book.roles.find(r => r.id === seg.roleId)
        playBlob(audio, { title: seg.text, segmentId: seg.id, role })
      } catch (err) {
        setNotice({ text: err instanceof Error ? err.message : '无法播放该句音频。', error: true })
        void refresh()
      }
    },
    [book, playBlob, refresh]
  )

  const handlePreviewVoice = useCallback(
    async (voice: Voice) => {
      try {
        const preview = await window.studio.preview(voice, '你好，这是一段角色音色试听。')
        playBlob(preview, { title: `${voice.name} · 音色试听` })
      } catch (err) {
        setNotice({ text: err instanceof Error ? err.message : '试听失败。', error: true })
      }
    },
    [playBlob]
  )

  const stepSegment = useCallback(
    (delta: number, autoPlay: boolean) => {
      if (!chapter || !chapter.segments.length) return
      const idx = chapter.segments.findIndex(s => s.id === selectedId)
      const nextIdx = idx < 0 ? 0 : idx + delta
      if (nextIdx < 0 || nextIdx >= chapter.segments.length) return
      const nextSeg = chapter.segments[nextIdx]
      setSelectedId(nextSeg.id)
      if (autoPlay && nextSeg.audio) {
        void playSegment(nextSeg)
      }
    },
    [chapter, selectedId, playSegment]
  )

  async function confirmRemoval() {
    if (!removal || !book) return
    const { command } = removal
    const next = await dispatch(command)
    const trackId = track?.segmentId
    if (trackId && !next.book?.chapters.some(c => c.segments.some(s => s.id === trackId))) {
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
      objectUrlRef.current = null
      setTrack(null)
    }
    if (command.type === 'removeBook') {
      setFilter('all')
      setSelectedId('')
    } else if (command.type === 'removeSegment' && chapter && selectedId === command.id) {
      const index = chapter.segments.findIndex(s => s.id === command.id)
      setSelectedId((chapter.segments[index + 1] ?? chapter.segments[index - 1])?.id ?? '')
    }
    setRemoval(null)
  }

  if (!state) {
    return (
      <div className="vn-app">
        <div className="vn-empty-state" style={{ gridRow: '1 / -1' }}>
          <strong>正在加载 Voice Novel 工作台…</strong>
          {notice?.error && <span style={{ color: 'var(--danger)' }}>{notice.text}</span>}
        </div>
      </div>
    )
  }

  const selectedSegment = chapter?.segments.find(s => s.id === selectedId) ?? null
  const selectedRole = selectedSegment
    ? book?.roles.find(r => r.id === selectedSegment.roleId)
    : undefined

  return (
    <div className="vn-app">
      <header className="vn-topbar">
        <div className="vn-brand">
          <span className="vn-brand-icon" aria-hidden="true">
            <AudioLines size={17} />
          </span>
          Voice Novel
        </div>

        {book && <>
          <span className="vn-divider-v" aria-hidden="true" />
          <div className="vn-book-select">
            <select
              aria-label="切换作品"
              value={book.id}
              disabled={jobBusy}
              onChange={e => void dispatch({ type: 'open', id: e.target.value })}
            >
              {state.books.map(b => (
                <option key={b.id} value={b.id}>
                  {b.title}（{b.count} 章）
                </option>
              ))}
            </select>
            {book.id === 'demo' && <span className="vn-demo-badge">示例作品</span>}
            <button type="button" className="vn-icon-btn vn-delete-trigger" disabled={jobBusy}
              aria-label="删除当前作品" title="删除当前作品" onClick={() => setRemoval({
                command: { type: 'removeBook', id: book.id }, title: '删除作品？',
                description: `「${book.title}」的 ${book.chapters.length} 章及其校对、批注记录将从工作台删除。`
              })}>
              <Trash2 size={16} />
            </button>
          </div>
        </>}

        <div className="vn-topbar-spacer" />

        <div className="vn-topbar-actions">
          <button
            type="button"
            className="vn-btn vn-btn-soft"
            disabled={jobBusy}
            onClick={() => setImportOpen(true)}
          >
            <FilePlus2 size={16} />
            导入小说
          </button>
          <button
            type="button"
            className="vn-btn"
            disabled={jobBusy}
            onClick={() => setSettingsTab('llm')}
          >
            <Settings2 size={16} />
            模型与音色设置
          </button>
          <GuideDialog />
          <button
            type="button"
            className="vn-icon-btn"
            aria-label={theme === 'dark' ? '切换到浅色模式' : '切换到深色模式'}
            title={theme === 'dark' ? '切换到浅色模式' : '切换到深色模式'}
            onClick={() => setTheme(t => (t === 'dark' ? 'light' : 'dark'))}
          >
            {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
          </button>
        </div>
      </header>

      <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden' }}>
        {notice && (
          <div
            className={`vn-banner ${notice.error ? 'vn-banner-error' : 'vn-banner-info'}`}
            role={notice.error ? 'alert' : 'status'}
          >
            {notice.error && <CircleAlert size={16} />}
            <span>{notice.text}</span>
            <button
              type="button"
              className="vn-btn vn-btn-sm"
              aria-label="关闭提示"
              onClick={() => setNotice(null)}
            >
              <X size={14} />
            </button>
          </div>
        )}

        {book && chapter ? <main className="vn-workspace" style={{ flex: 1 }}>
          <ChapterSidebar
            book={book}
            busy={jobBusy}
            onSelectChapter={id => void dispatch({ type: 'chapter', id })}
            onRemoveChapter={target => setRemoval({
              command: { type: 'removeChapter', id: target.id }, title: '删除章节？',
              description: `「${target.title}」及其中的 ${target.segments.length} 条台词将从「${book.title}」中删除。`
            })}
          />

          <SegmentList
            book={book}
            chapter={chapter}
            filter={filter}
            selectedId={selectedId}
            busy={jobBusy}
            onFilterChange={setFilter}
            onSelect={setSelectedId}
            onEditLine={async cmd => {
              await dispatch({ type: 'line', ...cmd })
            }}
            onPlaySegment={playSegment}
            onRemoveSegment={seg => setRemoval({
              command: { type: 'removeSegment', id: seg.id }, title: '删除台词？',
              description: `将从「${chapter.title}」中删除「${seg.text.slice(0, 60)}${seg.text.length > 60 ? '…' : ''}」。`
            })}
            onSynthesizeSegment={async seg => {
              await dispatch({ type: 'synthesize', scope: { segmentId: seg.id } })
            }}
            settings={state.settings}
            onOpenAnnotate={segment => setBatch({
              mode: 'annotate', bookId: book.id, chapterId: chapter.id, segmentId: segment?.id,
              initialAnnotation: segment && resolveVoice(book, state.settings, segment)?.provider.tagLibrary?.trim() ? 'tags' : 'speakers'
            })}
            onOpenSynthesize={() => setBatch({ mode: 'synthesize', bookId: book.id, chapterId: chapter.id })}
            onOpenExport={() => setBatch({ mode: 'export', bookId: book.id, chapterId: chapter.id })}
          />

          <RolePanel
            book={book}
            settings={state.settings}
            busy={jobBusy}
            onSaveRole={async role => {
              await dispatch({ type: 'role', role })
            }}
            onMergeRole={async (from, into) => {
              await dispatch({ type: 'mergeRole', from, into })
            }}
            onPreviewVoice={handlePreviewVoice}
            onOpenVoiceSettings={() => setSettingsTab('voices')}
          />
        </main> : <main className="vn-empty-state" style={{ flex: 1 }}>
          <strong>还没有作品</strong>
          <span>导入 TXT 或 Markdown 文本，开始制作有声书。</span>
          <button type="button" className="vn-btn vn-btn-primary" onClick={() => setImportOpen(true)}>
            <FilePlus2 size={16} />导入小说
          </button>
        </main>}
      </div>

      {book && chapter && <PlayerBar
        track={track}
        selectedSegment={selectedSegment}
        selectedRole={selectedRole}
        job={job}
        onPrev={() => stepSegment(-1, true)}
        onNext={() => stepSegment(1, true)}
        onPlaySelected={() => {
          if (selectedSegment?.audio) void playSegment(selectedSegment)
        }}
        onEnded={() => {
          if (track?.segmentId) stepSegment(1, true)
        }}
        onJobControl={async action => {
          await dispatch({ type: action })
        }}
        onReveal={async () => {
          await window.studio.reveal()
        }}
      />}

      {removal && <RemoveDialog title={removal.title} description={removal.description}
        onCancel={() => setRemoval(null)} onConfirm={confirmRemoval} />}

      {settingsTab && (
        <div className="vn-dialog-overlay" role="dialog" aria-modal="true" aria-label="模型与音色设置">
          <SettingsPanel
            settings={state.settings}
            initialTab={settingsTab}
            onChange={async (change: SettingsChange) => {
              await dispatch(change)
            }}
            onClose={() => setSettingsTab(null)}
            onPlay={(preview, title) => playBlob(preview, { title })}
          />
        </div>
      )}

      <ImportDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onCreate={async (title, text) => {
          await dispatch({ type: 'create', title, text })
          setFilter('all')
        }}
      />

      {book && batch?.bookId === book.id && <BatchDialog
        key={batch.segmentId ?? batch.mode}
        mode={batch.mode}
        chapterId={batch.chapterId}
        segmentId={batch.segmentId}
        initialAnnotation={batch.initialAnnotation}
        book={book}
        settings={state.settings}
        onClose={() => setBatch(null)}
        onStartAnnotate={async (mode, scope) => {
          await dispatch({ type: 'annotate', mode, scope })
        }}
        onStartSynthesize={async scope => {
          await dispatch({ type: 'synthesize', scope })
        }}
        onStartExport={async opts => {
          await dispatch({ type: 'export', ...opts })
        }}
        onJumpToPending={() => setFilter('pending')}
        onOpenSettings={tab => setSettingsTab(tab)}
      />}
    </div>
  )
}
