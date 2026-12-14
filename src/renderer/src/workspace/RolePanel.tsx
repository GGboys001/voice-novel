import { useState } from 'react'
import { Edit3, GitMerge, Mic, Play, Plus, Users, X } from 'lucide-react'
import type { Book, Role, Settings, Voice } from '../../../shared/types'
import { ROLE_COLORS, roleColor } from './colors'

interface RolePanelProps {
  book: Book
  settings: Settings
  busy: boolean
  onSaveRole: (role: Role) => Promise<void>
  onMergeRole: (from: string, into: string) => Promise<void>
  onPreviewVoice: (voice: Voice) => Promise<void>
  onOpenVoiceSettings: () => void
}

export function RolePanel({
  book,
  settings,
  busy,
  onSaveRole,
  onMergeRole,
  onPreviewVoice,
  onOpenVoiceSettings
}: RolePanelProps) {
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draftName, setDraftName] = useState('')
  const [draftAliases, setDraftAliases] = useState('')
  const [draftColor, setDraftColor] = useState(0)
  const [adding, setAdding] = useState(false)
  const [mergingId, setMergingId] = useState<string | null>(null)
  const [mergeTarget, setMergeTarget] = useState('')
  const [voiceConfirm, setVoiceConfirm] = useState<{
    role: Role
    nextVoiceId: string
    affected: number
  } | null>(null)
  const [previewingId, setPreviewingId] = useState<string | null>(null)
  const [voiceProviders, setVoiceProviders] = useState(() => new Map<string, string>())
  const tts = settings.providers.filter(p => p.kind === 'tts')

  const lineCounts = new Map<string, { total: number; cached: number }>()
  for (const ch of book.chapters) {
    for (const seg of ch.segments) {
      if (!seg.roleId) continue
      const entry = lineCounts.get(seg.roleId) ?? { total: 0, cached: 0 }
      entry.total++
      if (seg.audio) entry.cached++
      lineCounts.set(seg.roleId, entry)
    }
  }

  function startEdit(role: Role) {
    setAdding(false)
    setMergingId(null)
    setEditingId(role.id)
    setDraftName(role.name)
    setDraftAliases(role.aliases.join('、'))
    setDraftColor(role.color)
  }

  function startAdd() {
    setEditingId(null)
    setMergingId(null)
    setAdding(true)
    setDraftName('')
    setDraftAliases('')
    setDraftColor(book.roles.length % ROLE_COLORS.length)
  }

  function parseAliases(raw: string): string[] {
    return [
      ...new Set(
        raw
          .split(/[,，、;；\s]+/)
          .map(s => s.trim())
          .filter(Boolean)
      )
    ]
  }

  async function submitRole(existing?: Role) {
    const name = existing?.id === 'narrator' ? '旁白' : draftName.trim()
    if (!name) return
    const aliases = parseAliases(draftAliases).filter(a => a !== name)
    await onSaveRole({
      id: existing?.id ?? crypto.randomUUID(),
      name,
      aliases,
      voiceId: existing?.voiceId ?? '',
      color: draftColor
    })
    setEditingId(null)
    setAdding(false)
  }

  async function handleVoiceChange(role: Role, nextVoiceId: string) {
    if (role.voiceId === nextVoiceId) return
    const affected = lineCounts.get(role.id)?.cached ?? 0
    if (affected > 0) {
      setVoiceConfirm({ role, nextVoiceId, affected })
      return
    }
    await onSaveRole({ ...role, voiceId: nextVoiceId })
  }

  async function confirmVoiceChange() {
    if (!voiceConfirm) return
    const { role, nextVoiceId } = voiceConfirm
    setVoiceConfirm(null)
    await onSaveRole({ ...role, voiceId: nextVoiceId })
  }

  const otherRoles = (id: string) => book.roles.filter(r => r.id !== id && r.id !== 'narrator')

  return (
    <section className="vn-pane vn-pane-side" aria-label="角色与音色">
      <div className="vn-pane-head">
        <h2>
          <Users size={16} />
          角色与音色 ({book.roles.length})
        </h2>
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            type="button"
            className="vn-btn vn-btn-sm"
            disabled={busy}
            onClick={onOpenVoiceSettings}
            title="管理 TTS 音色库"
          >
            <Mic size={14} />
            音色库
          </button>
          <button
            type="button"
            className="vn-btn vn-btn-soft vn-btn-sm"
            disabled={busy}
            onClick={startAdd}
          >
            <Plus size={14} />
            新建
          </button>
        </div>
      </div>

      <div className="vn-pane-body">
        {voiceConfirm && (
          <div
            className="vn-seg-error"
            style={{
              background: 'var(--warn-soft)',
              color: 'var(--warn)',
              flexDirection: 'column',
              alignItems: 'stretch',
              marginBottom: 10
            }}
            role="alert"
          >
            <span>
              更换「{voiceConfirm.role.name}」的音色后，已有{' '}
              <strong>{voiceConfirm.affected}</strong> 条已生成音频将失效并需重新合成。确定更换吗？
            </span>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="vn-btn vn-btn-sm"
                onClick={() => setVoiceConfirm(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="vn-btn vn-btn-primary vn-btn-sm"
                onClick={() => void confirmVoiceChange()}
              >
                确认更换
              </button>
            </div>
          </div>
        )}

        {adding && (
          <div className="vn-role-card" style={{ marginBottom: 10, borderLeftColor: roleColor(draftColor).accent }}>
            <div className="vn-role-head">
              <span className="vn-role-name">新建角色</span>
              <button type="button" className="vn-btn vn-btn-sm" onClick={() => setAdding(false)}>
                <X size={14} />
              </button>
            </div>
            <div className="vn-role-editor" style={{ borderTop: 0, paddingTop: 0 }}>
              <input
                placeholder="角色名称（如：林澈）"
                value={draftName}
                maxLength={100}
                onChange={e => setDraftName(e.target.value)}
              />
              <input
                placeholder="别名，用顿号或逗号分隔（如：阿澈、小林）"
                value={draftAliases}
                onChange={e => setDraftAliases(e.target.value)}
              />
              <div className="vn-color-swatches" role="group" aria-label="选择角色色标">
                {ROLE_COLORS.map((c, idx) => (
                  <button
                    key={c.label}
                    type="button"
                    className="vn-swatch"
                    style={{ background: c.accent }}
                    aria-label={c.label}
                    aria-pressed={draftColor === idx}
                    onClick={() => setDraftColor(idx)}
                  />
                ))}
              </div>
              <button
                type="button"
                className="vn-btn vn-btn-primary vn-btn-sm"
                disabled={busy || !draftName.trim()}
                onClick={() => void submitRole()}
              >
                保存角色
              </button>
            </div>
          </div>
        )}

        <div className="vn-role-list">
          {book.roles.map(role => {
            const palette = roleColor(role.color)
            const counts = lineCounts.get(role.id) ?? { total: 0, cached: 0 }
            const voice = settings.voices.find(v => v.id === role.voiceId)
            const boundProvider = tts.find(p => p.id === voice?.providerId)
            const boundVoice = boundProvider ? voice : undefined
            const provider = tts.find(p => p.id === voiceProviders.get(role.id)) ?? boundProvider ?? (tts.length === 1 ? tts[0] : undefined)
            const voices = provider ? settings.voices.filter(v => v.providerId === provider.id) : []
            const outsideScope = boundVoice && boundVoice.providerId !== provider?.id
            const emptyLabel = !tts.length ? '请先添加 TTS 配置' : !provider ? '请先选择 TTS 配置' : !voices.length ? '此配置暂无音色' : '选择音色'
            const isNarrator = role.id === 'narrator'
            const isEditing = editingId === role.id
            const isMerging = mergingId === role.id
            const mergeCandidates = otherRoles(role.id)

            return (
              <div
                key={role.id}
                className="vn-role-card"
                style={{ '--role-accent': palette.accent } as React.CSSProperties}
              >
                <div className="vn-role-head">
                  <span
                    className="vn-role-tag"
                    style={{
                      background: palette.bg,
                      color: palette.fg,
                      borderColor: palette.border
                    }}
                  >
                    <span className="vn-role-dot" style={{ background: palette.accent }} />
                    {role.name}
                  </span>
                  <span style={{ fontSize: 12, color: 'var(--text-muted)', flex: 1 }}>
                    {counts.total} 句{counts.cached > 0 ? ` · ${counts.cached} 已配` : ''}
                  </span>
                  <button
                    type="button"
                    className="vn-btn vn-btn-sm"
                    disabled={busy}
                    title="编辑角色"
                    aria-label={`编辑 ${role.name}`}
                    onClick={() => (isEditing ? setEditingId(null) : startEdit(role))}
                  >
                    <Edit3 size={13} />
                  </button>
                  {!isNarrator && mergeCandidates.length > 0 && (
                    <button
                      type="button"
                      className="vn-btn vn-btn-sm"
                      disabled={busy}
                      title="合并到其他角色"
                      aria-label={`合并 ${role.name}`}
                      onClick={() => {
                        setEditingId(null)
                        if (isMerging) setMergingId(null)
                        else {
                          setMergingId(role.id)
                          setMergeTarget(mergeCandidates[0].id)
                        }
                      }}
                    >
                      <GitMerge size={13} />
                    </button>
                  )}
                </div>

                {role.aliases.length > 0 && (
                  <div className="vn-role-aliases" aria-label="别名">
                    {role.aliases.map(alias => (
                      <span key={alias} className="vn-alias-chip">
                        {alias}
                      </span>
                    ))}
                  </div>
                )}

                {tts.length > 0 && <label className="vn-role-voice-row vn-role-provider">
                  <span>TTS 配置</span>
                  <select
                    aria-label={`${role.name}的 TTS 配置`}
                    value={provider?.id ?? ''}
                    disabled={busy}
                    onChange={e => {
                      const id = e.target.value
                      setVoiceProviders(prev => new Map(prev).set(role.id, id))
                      setVoiceConfirm(prev => prev?.role.id === role.id ? null : prev)
                    }}
                  >
                    <option value="" disabled>请选择 TTS 配置</option>
                    {tts.map(p => <option key={p.id} value={p.id}>{p.name}{p.model ? ` · ${p.model}` : ''}</option>)}
                  </select>
                </label>}
                {outsideScope && <small className="vn-role-provider">当前绑定：{boundProvider?.name} · {boundVoice.name}</small>}
                <div className="vn-role-voice-row">
                  <select
                    aria-label={`${role.name}的音色`}
                    value={boundVoice?.id ?? ''}
                    disabled={busy || (!voices.length && !boundVoice)}
                    onChange={e => void handleVoiceChange(role, e.target.value)}
                  >
                    {outsideScope && <option value={boundVoice.id} disabled>{emptyLabel}</option>}
                    <option value="" disabled={!boundVoice}>{boundVoice ? '解除绑定' : emptyLabel}</option>
                    {voices.map(v => (
                      <option key={v.id} value={v.id}>
                        {v.name} ({v.voiceId})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="vn-btn vn-btn-sm"
                    disabled={!boundVoice || previewingId === role.id}
                    title={boundVoice ? `试听音色「${boundVoice.name}」` : '请先绑定音色'}
                    aria-label={`试听 ${role.name}`}
                    onClick={async () => {
                      if (!boundVoice) return
                      setPreviewingId(role.id)
                      try {
                        await onPreviewVoice(boundVoice)
                      } finally {
                        setPreviewingId(null)
                      }
                    }}
                  >
                    <Play size={13} />
                    {previewingId === role.id ? '合成中' : '试听'}
                  </button>
                </div>

                {isEditing && (
                  <div className="vn-role-editor">
                    <input
                      value={draftName}
                      disabled={isNarrator}
                      maxLength={100}
                      placeholder="角色名称"
                      onChange={e => setDraftName(e.target.value)}
                    />
                    <input
                      value={draftAliases}
                      placeholder="别名（顿号或逗号分隔）"
                      onChange={e => setDraftAliases(e.target.value)}
                    />
                    <div className="vn-color-swatches" role="group" aria-label="角色色标">
                      {ROLE_COLORS.map((c, idx) => (
                        <button
                          key={c.label}
                          type="button"
                          className="vn-swatch"
                          style={{ background: c.accent }}
                          aria-label={c.label}
                          aria-pressed={draftColor === idx}
                          onClick={() => setDraftColor(idx)}
                        />
                      ))}
                    </div>
                    <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                      <button
                        type="button"
                        className="vn-btn vn-btn-sm"
                        onClick={() => setEditingId(null)}
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        className="vn-btn vn-btn-primary vn-btn-sm"
                        disabled={busy || !draftName.trim()}
                        onClick={() => void submitRole(role)}
                      >
                        保存
                      </button>
                    </div>
                  </div>
                )}

                {isMerging && (
                  <div className="vn-role-editor">
                    <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      将「{role.name}」的台词与别名并入：
                    </span>
                    <select value={mergeTarget} onChange={e => setMergeTarget(e.target.value)}>
                      {mergeCandidates.map(r => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                    </select>
                    <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                      <button
                        type="button"
                        className="vn-btn vn-btn-sm"
                        onClick={() => setMergingId(null)}
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        className="vn-btn vn-btn-danger vn-btn-sm"
                        disabled={busy || !mergeTarget}
                        onClick={async () => {
                          await onMergeRole(role.id, mergeTarget)
                          setMergingId(null)
                        }}
                      >
                        确认合并
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
    </section>
  )
}
