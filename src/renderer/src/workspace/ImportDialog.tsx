import { useEffect, useRef, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { FileText, Upload, X } from 'lucide-react'
import { ChapterGuide, chapterSample } from './ChapterGuide'

interface ImportDialogProps {
  open: boolean
  onClose: () => void
  onCreate: (title: string, text: string) => Promise<void>
}

export function ImportDialog({ open, onClose, onCreate }: ImportDialogProps) {
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [preview, setPreview] = useState<{ title: string; length: number }[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const textInput = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (!open) return
    const trimmed = text.trim()
    if (!trimmed) {
      setPreview([])
      return
    }
    let cancelled = false
    const timer = setTimeout(() => {
      void window.studio
        .parse(trimmed)
        .then(list => {
          if (!cancelled) setPreview(list)
        })
        .catch(() => {
          if (!cancelled) setPreview([])
        })
    }, 180)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [open, text])

  async function pickFile() {
    setError('')
    try {
      const loaded = await window.studio.readText()
      if (!loaded) return
      setTitle(loaded.title)
      setText(loaded.text)
    } catch (err) {
      setError(err instanceof Error ? err.message : '读取文件失败。')
    }
  }

  function fillExample() {
    if (busy || text.trim()) return
    setTitle(current => current.trim() ? current : '分章示例')
    setText(chapterSample)
    setError('')
    textInput.current?.focus()
  }

  async function submit() {
    if (!title.trim()) {
      setError('请填写作品名称。')
      return
    }
    if (!text.trim()) {
      setError('请导入文本文件或粘贴小说正文。')
      return
    }
    setBusy(true)
    setError('')
    try {
      await onCreate(title.trim(), text)
      setTitle('')
      setText('')
      setPreview([])
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建作品失败。')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={v => !v && !busy && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="vn-dialog-overlay">
          <Dialog.Content className="vn-dialog" aria-describedby={undefined}>
            <div className="vn-dialog-head">
              <Dialog.Title style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <FileText size={18} />
                导入小说
              </Dialog.Title>
              <button
                type="button"
                className="vn-icon-btn"
                aria-label="关闭"
                disabled={busy}
                onClick={onClose}
              >
                <X size={18} />
              </button>
            </div>

            <div className="vn-dialog-body">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <button
                  type="button"
                  className="vn-btn vn-btn-soft"
                  disabled={busy}
                  onClick={() => void pickFile()}
                >
                  <Upload size={16} />
                  选择 TXT / MD 文件（UTF-8 / GB18030）
                </button>
                <span style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                  或直接在下方粘贴正文
                </span>
              </div>

              <label className="vn-field">
                作品名称
                <input
                  value={title}
                  maxLength={100}
                  placeholder="例如：潮汐邮局"
                  onChange={e => setTitle(e.target.value)}
                />
              </label>

              <label className="vn-field">
                小说正文
                <textarea
                  ref={textInput}
                  rows={8}
                  value={text}
                  placeholder="粘贴小说内容，系统会自动识别“第一章 / Chapter 1 / 序章”等标题分章；无标题时按单章处理。"
                  onChange={e => setText(e.target.value)}
                />
              </label>

              <details className="vn-import-guide">
                <summary>章节怎么识别？查看规则与示例</summary>
                <ChapterGuide />
                {!text.trim() && <button type="button" className="vn-btn vn-btn-sm" disabled={busy} onClick={fillExample}>
                  填入分章示例
                </button>}
              </details>

              {preview.length > 0 && (
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                    分章预览（共 {preview.length} 章）
                  </div>
                  <div className="vn-chapter-preview">
                    {preview.map((ch, idx) => (
                      <div key={`${ch.title}-${idx}`} className="vn-chapter-preview-row">
                        <span>
                          {idx + 1}. {ch.title}
                        </span>
                        <span style={{ color: 'var(--text-muted)' }}>{ch.length} 字</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {error && (
                <div className="vn-seg-error" role="alert">
                  {error}
                </div>
              )}
            </div>

            <div className="vn-dialog-foot">
              <button type="button" className="vn-btn" disabled={busy} onClick={onClose}>
                取消
              </button>
              <button
                type="button"
                className="vn-btn vn-btn-primary"
                disabled={busy || !title.trim() || !text.trim()}
                onClick={() => void submit()}
              >
                {busy ? '导入中…' : '创建作品'}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
