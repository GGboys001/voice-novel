import { useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { Bot, CircleAlert, Download, Sparkles, X } from 'lucide-react'
import { annotationTargets } from '../../../shared/annotation'
import { summarize } from '../../../shared/audio'
import type { AnnotationMode, Book, Scope, Settings } from '../../../shared/types'

export type BatchMode = 'annotate' | 'synthesize' | 'export'

const annotationChoices: { value: AnnotationMode; label: string; description: string }[] = [
  { value: 'speakers', label: '仅识别说话人', description: '区分旁白和角色，不生成新的语音标签。' },
  { value: 'tags', label: '仅添加语音标签', description: '沿用已有说话人，不改角色归属。' },
  { value: 'both', label: '先识别说话人，再加语音标签', description: '根据识别结果和角色音色，选用对应的标签库。' }
]

interface BatchDialogProps {
  chapterId: string
  segmentId?: string
  initialAnnotation?: AnnotationMode
  mode: BatchMode
  book: Book
  settings: Settings
  onClose: () => void
  onStartAnnotate: (mode: AnnotationMode, scope: Scope) => Promise<void>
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
  chapterId,
  segmentId,
  initialAnnotation = 'speakers',
  book,
  settings,
  onClose,
  onStartAnnotate,
  onStartSynthesize,
  onStartExport,
  onJumpToPending,
  onOpenSettings
}: BatchDialogProps) {
  const [range, setRange] = useState<'chapter' | 'book'>('chapter')
  const [annotation, setAnnotation] = useState(initialAnnotation)
  const [onlyPending, setOnlyPending] = useState(false)
  const [failedOnly, setFailedOnly] = useState(false)
  const [format, setFormat] = useState<'mp3' | 'wav'>('mp3')
  const [gapMs, setGapMs] = useState(350)
  const [separate, setSeparate] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const scope: Scope = {
    segmentId,
    chapterId: range === 'chapter' ? chapterId : undefined,
    onlyPending: mode === 'annotate' && annotation !== 'tags' && !segmentId && onlyPending ? true : undefined,
    failedOnly: mode !== 'export' && !segmentId && failedOnly ? true : undefined
  }
  const stats = summarize(book, settings, scope)
  const activeLLM = settings.providers.find(p => p.kind === 'llm' && p.id === settings.llmId)
  const missingAudio = stats.total - stats.ready
  const targets = mode === 'annotate' ? annotationTargets(book, settings, scope, annotation) : null
  const hasTargets = !!(targets?.speakers.length || targets?.tags.length)
  const single = segmentId && book.chapters.find(ch => ch.id === chapterId)?.segments.find(line => line.id === segmentId)

  async function run() {
    setBusy(true)
    setError('')
    try {
      if (mode === 'annotate') await onStartAnnotate(annotation, scope)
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
    <Dialog.Root open onOpenChange={v => !v && !busy && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="vn-dialog-overlay">
          <Dialog.Content className="vn-dialog" aria-describedby={undefined}>
            <div className="vn-dialog-head">
              <Dialog.Title style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {mode === 'annotate' && (
                  <>
                    <Bot size={18} />
                    {segmentId ? '切分与标注 · 本句' : '切分与标注'}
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
              {!segmentId && (
                <label className="vn-field">
                  处理范围
                  <select value={range} onChange={e => setRange(e.target.value as 'chapter' | 'book')}>
                    <option value="chapter">仅当前章节</option>
                    <option value="book">整部作品（共 {book.chapters.length} 章）</option>
                  </select>
                </label>
              )}

              {targets && (
                <>
                  {single && <div className="vn-stat-box">
                    <small>本次只标注这一句</small>
                    <strong>{single.text.slice(0, 80)}{single.text.length > 80 ? '…' : ''}</strong>
                  </div>}
                  <fieldset className="vn-annotation-options" disabled={busy}>
                    <legend>标注内容</legend>
                    {annotationChoices.map(choice => <label key={choice.value}>
                      <input type="radio" name="annotation" value={choice.value}
                        checked={annotation === choice.value} onChange={() => { setAnnotation(choice.value); setError('') }} />
                      <span><strong>{choice.label}</strong><small>{choice.description}</small></span>
                    </label>)}
                  </fieldset>
                  {!segmentId && <div className="vn-annotation-filters">
                    {annotation !== 'tags' && <label>
                      <input type="checkbox" checked={onlyPending} onChange={e => setOnlyPending(e.target.checked)} />
                      仅处理「待确认」台词
                    </label>}
                    <label>
                      <input type="checkbox" checked={failedOnly} onChange={e => setFailedOnly(e.target.checked)} />
                      仅重试「异常」台词
                    </label>
                  </div>}
                  <div className="vn-stat-box">
                    <small>{activeLLM ? `语言模型：${activeLLM.name} (${activeLLM.model || '自定义'})` : '尚未配置 LLM'}</small>
                    <strong>
                      {annotation !== 'tags' && `识别说话人 ${targets.speakers.length} 句`}
                      {annotation === 'both' && ' · '}
                      {annotation !== 'speakers' && `${annotation === 'both' ? '当前可' : ''}标语音标签 ${targets.tags.length} 句`}
                    </strong>
                    {annotation !== 'tags' && <small>人工锁定的说话人不会被覆盖。</small>}
                    {annotation !== 'speakers' && <small>
                      {segmentId ? '说话人不变时，只在重标成功后替换旧标签。' : '保留已有且有效的语音标签。'}
                      {annotation === 'both' ? '标签数量按识别结果重算。' : ''}
                      {!hasTargets && targets.withoutLibrary > 0 ? '范围内没有符合条件的音色和标签库。' : '没有绑定标签库的台词会跳过。'}
                    </small>}
                  </div>
                  {!activeLLM && (
                    <div className="vn-seg-error">
                      <CircleAlert size={15} />
                      <span style={{ flex: 1 }}>请先配置并选择语言模型（LLM）。</span>
                      <button type="button" className="vn-btn vn-btn-sm" onClick={() => {
                        onClose()
                        onOpenSettings('llm')
                      }}>
                        去配置 LLM
                      </button>
                    </div>
                  )}
                  {annotation !== 'speakers' && !hasTargets && targets.withoutLibrary > 0 && (
                    <div className="vn-stat-box">
                      <small>为角色绑定音色，并在对应的 TTS 配置中填写标签库。</small>
                      <button type="button" className="vn-btn vn-btn-sm" style={{ alignSelf: 'start' }} onClick={() => {
                        onClose()
                        onOpenSettings('tts')
                      }}>
                        配置标签库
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

              {mode !== 'export' && (
                <small style={{ color: 'var(--text-muted)' }}>
                  {mode === 'annotate' && '漏标或异常结果会自动复核一次。'}
                  请求会发给您配置的服务，可能产生费用。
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
                  (mode === 'annotate' && (!activeLLM || !hasTargets)) ||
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
