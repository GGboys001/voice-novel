import { useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { Bot, CircleAlert, Download, Sparkles, Wand2, X } from 'lucide-react'
import { validDirection } from '../../../shared/direction'
import { resolveVoice, scopeLines, summarize } from '../../../shared/audio'
import type { Book, Scope, Settings } from '../../../shared/types'

export type BatchMode = 'analyze' | 'direct' | 'synthesize' | 'export' | null

interface BatchDialogProps {
  directId?: string
  onStartDirect: (scope: Scope) => Promise<void>
  mode: BatchMode
  book: Book
  settings: Settings
  onClose: () => void
  onStartAnalyze: (scope: Scope) => Promise<void>
  onStartSynthesize: (scope: Scope) => Promise<void>
  onStartExport: (opts: {
    scope: Scope
    format: 'mp3' | 'wav'
    gapMs: number
    separate: boolean
  }) => Promise<void>
  onJumpToPending: () => void
  onOpenSettings: (tab: 'llm' | 'tts' | 'voices') => void
}

export function BatchDialog({
  mode,
  directId,
  onStartDirect,
  book,
  settings,
  onClose,
  onStartAnalyze,
  onStartSynthesize,
  onStartExport,
  onJumpToPending,
  onOpenSettings
}: BatchDialogProps) {
  const [range, setRange] = useState<'chapter' | 'book'>('chapter')
  const [onlyPending, setOnlyPending] = useState(false)
  const [failedOnly, setFailedOnly] = useState(false)
  const [format, setFormat] = useState<'mp3' | 'wav'>('mp3')
  const [gapMs, setGapMs] = useState(350)
  const [separate, setSeparate] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  if (!mode) return null

  const scope: Scope = {
    segmentId: directId,
    chapterId: range === 'chapter' ? book.chapterId : undefined,
    onlyPending: mode === 'analyze' && onlyPending ? true : undefined,
    failedOnly: mode !== 'export' && failedOnly ? true : undefined
  }
  const stats = summarize(book, settings, scope)
  const activeLLM = settings.providers.find(p => p.kind === 'llm' && p.id === settings.llmId)
  const missingAudio = stats.total - stats.ready
  const directLines = mode === 'direct' ? scopeLines(book, scope) : []
  const directTargets = directLines.filter(l => resolveVoice(book, settings, l)?.provider.tagLibrary?.trim())
  const directTodo = directId ? directTargets.length : directTargets.filter(l => !validDirection(book, settings, l)).length
  const directSkipped = directLines.length - directTargets.length

  async function run() {
    setBusy(true)
    setError('')
    try {
      if (mode === 'analyze') await onStartAnalyze(scope)
      else if (mode === 'direct') await onStartDirect(scope)
      else if (mode === 'synthesize') await onStartSynthesize(scope)
      else await onStartExport({ scope, format, gapMs, separate: range === 'book' && separate })
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : '启动任务失败。')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog.Root open={!!mode} onOpenChange={v => !v && !busy && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="vn-dialog-overlay">
          <Dialog.Content className="vn-dialog" aria-describedby={undefined}>
            <div className="vn-dialog-head">
              <Dialog.Title style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {mode === 'analyze' && (
                  <>
                    <Bot size={18} />
                    LLM 自动标注说话人
                  </>
                )}
                {mode === 'direct' && (
                  <>
                    <Wand2 size={18} />
                    LLM 标注语音标签
                  </>
                )}
                {mode === 'synthesize' && (
                  <>
                    <Sparkles size={18} />
                    批量配音合成
                  </>
                )}
                {mode === 'export' && (
                  <>
                    <Download size={18} />
                    导出有声书音频
                  </>
                )}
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
              {!(mode === 'direct' && directId) && (
                <label className="vn-field">
                  处理范围
                  <select value={range} onChange={e => setRange(e.target.value as 'chapter' | 'book')}>
                    <option value="chapter">仅当前章节</option>
                    <option value="book">整部作品（共 {book.chapters.length} 章）</option>
                  </select>
                </label>
              )}

              {mode === 'direct' && (
                <>
                  <div className="vn-stat-box">
                    <small>
                      {directId
                        ? '重新标注选中的这一句，已有标注会被替换'
                        : '按每个角色所绑定 TTS 的标签库，结合前后文标注语气、情绪和副语言；已有且有效的标注不会重做'}
                    </small>
                    <strong>
                      {directId ? '仅这一句' : `本次标注 ${directTodo} 句`}
                      {directSkipped > 0 ? ` · 跳过 ${directSkipped} 句未绑定标签库音色` : ''}
                    </strong>
                  </div>
                  {!activeLLM && (
                    <div className="vn-seg-error">
                      <CircleAlert size={15} />
                      <span style={{ flex: 1 }}>语音标签需要使用语言模型（LLM），请先配置并选择。</span>
                      <button
                        type="button"
                        className="vn-btn vn-btn-sm"
                        onClick={() => {
                          onClose()
                          onOpenSettings('llm')
                        }}
                      >
                        去配置 LLM
                      </button>
                    </div>
                  )}
                  {!directTargets.length && (
                    <div className="vn-seg-error">
                      <CircleAlert size={15} />
                      <span style={{ flex: 1 }}>范围内没有绑定到带标签库 TTS 的台词。</span>
                      <button
                        type="button"
                        className="vn-btn vn-btn-sm"
                        onClick={() => {
                          onClose()
                          onOpenSettings('tts')
                        }}
                      >
                        配置标签库
                      </button>
                    </div>
                  )}
                </>
              )}

              {mode === 'analyze' && (
                <>
                  <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={onlyPending}
                        onChange={e => setOnlyPending(e.target.checked)}
                      />
                      仅分析「待确认」片段
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={failedOnly}
                        onChange={e => setFailedOnly(e.target.checked)}
                      />
                      仅重试「异常」片段
                    </label>
                  </div>
                  <div className="vn-stat-box">
                    <small>当前语言模型（人工校对过的台词会自动保留，不会被覆盖）</small>
                    <strong>{activeLLM ? `${activeLLM.name} (${activeLLM.model || '自定义'})` : '尚未配置 LLM'}</strong>
                  </div>
                  {!activeLLM && (
                    <div className="vn-seg-error">
                      <CircleAlert size={15} />
                      <span style={{ flex: 1 }}>请先在设置中配置并选择语言模型（LLM）。</span>
                      <button
                        type="button"
                        className="vn-btn vn-btn-sm"
                        onClick={() => {
                          onClose()
                          onOpenSettings('llm')
                        }}
                      >
                        去配置 LLM
                      </button>
                    </div>
                  )}
                </>
              )}

              {mode === 'synthesize' && (
                <>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={failedOnly}
                      onChange={e => setFailedOnly(e.target.checked)}
                    />
                    仅重试失败片段
                  </label>

                  <div className="vn-summary-grid">
                    <div className="vn-stat-box">
                      <small>总台词 / 复用缓存</small>
                      <strong>
                        {stats.total} / {stats.ready}
                      </strong>
                    </div>
                    <div className="vn-stat-box">
                      <small>待确认 / 未绑音色</small>
                      <strong style={{ color: stats.pending || stats.unbound ? 'var(--danger)' : undefined }}>
                        {stats.pending} / {stats.unbound}
                      </strong>
                    </div>
                    <div className="vn-stat-box">
                      <small>预计合成字数</small>
                      <strong>{stats.chars} 字</strong>
                    </div>
                  </div>

                  {stats.pending > 0 && (
                    <div className="vn-seg-error">
                      <CircleAlert size={15} />
                      <span style={{ flex: 1 }}>还有 {stats.pending} 条台词未确认说话人，请先校对。</span>
                      <button
                        type="button"
                        className="vn-btn vn-btn-sm"
                        onClick={() => {
                          onClose()
                          onJumpToPending()
                        }}
                      >
                        定位待确认
                      </button>
                    </div>
                  )}
                  {stats.unbound > 0 && (
                    <div className="vn-seg-error">
                      <CircleAlert size={15} />
                      <span style={{ flex: 1 }}>
                        有 {stats.unbound} 条台词所属角色尚未绑定音色，请在右侧角色栏绑定。
                      </span>
                      <button
                        type="button"
                        className="vn-btn vn-btn-sm"
                        onClick={() => {
                          onClose()
                          onOpenSettings('voices')
                        }}
                      >
                        管理音色
                      </button>
                    </div>
                  )}
                </>
              )}

              {mode === 'export' && (
                <>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                    <label className="vn-field">
                      导出格式
                      <select value={format} onChange={e => setFormat(e.target.value as 'mp3' | 'wav')}>
                        <option value="mp3">MP3（128 kbps，体积小）</option>
                        <option value="wav">WAV（24 kHz 无损 PCM）</option>
                      </select>
                    </label>
                    <label className="vn-field">
                      句间停顿（毫秒）
                      <input
                        type="number"
                        min={0}
                        max={5000}
                        step={50}
                        value={gapMs}
                        onChange={e => setGapMs(Math.max(0, Math.min(5000, Number(e.target.value) || 0)))}
                      />
                    </label>
                  </div>

                  {range === 'book' && (
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={separate}
                        onChange={e => setSeparate(e.target.checked)}
                      />
                      按章节分别导出为多个音频文件
                    </label>
                  )}

                  <div className="vn-stat-box">
                    <small>音频就绪情况（存在缺失音频时不会静默跳句）</small>
                    <strong>
                      {stats.ready} / {stats.total} 句已就绪
                    </strong>
                  </div>

                  {missingAudio > 0 && (
                    <div className="vn-seg-error">
                      <CircleAlert size={15} />
                      <span>还有 {missingAudio} 条台词未生成或已过期，请先完成配音合成后再导出。</span>
                    </div>
                  )}
                </>
              )}

              {(mode === 'analyze' || mode === 'direct' || mode === 'synthesize') && (
                <small style={{ color: 'var(--text-muted)' }}>
                  提示：点击开始后会调用您配置的第三方或本地接口，按服务商计费规则可能产生费用。
                </small>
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
                disabled={
                  busy ||
                  (mode === 'analyze' && !activeLLM) ||
                  (mode === 'direct' && (!activeLLM || directTodo === 0)) ||
                  (mode === 'synthesize' && (stats.pending > 0 || stats.unbound > 0 || stats.chars === 0)) ||
                  (mode === 'export' && (stats.total === 0 || missingAudio > 0))
                }
                onClick={() => void run()}
              >
                {busy ? '正在启动…' : mode === 'export' ? '选择保存位置并导出' : '开始任务'}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
