import { useRef, useState } from 'react'
import { AudioLines, Bot, Check, CircleAlert, Mic, Play, Plug, Plus, Settings2, Trash2, X } from 'lucide-react'
import { validateLibrary } from '../../../shared/direction'
import { modeName, newProvider, validateProvider } from '../../../shared/providers'
import type { CatalogItem, Kind, Preview, Provider, Settings, SettingsChange, Voice } from '../../../shared/types'
import { ProviderFields, VoiceFields } from './SettingsFields'
import './settings.css'

type Tab = Kind | 'voices'
type Entry = Provider | Voice
type Action = 'save' | 'test' | 'remove' | 'select' | 'import' | 'models'
interface SettingsPanelProps {
  settings: Settings
  initialTab: Tab
  onChange: (change: SettingsChange) => Promise<void>
  onClose: () => void
  onPlay: (preview: Preview, title: string) => void
}

const tabs = [
  { id: 'llm', icon: Bot, name: '语言模型', tag: 'LLM' },
  { id: 'tts', icon: AudioLines, name: '语音合成', tag: 'TTS' },
  { id: 'voices', icon: Mic, name: '音色管理', tag: '' }
] as const

function entries(settings: Settings, tab: Tab, providerId: string): Entry[] {
  return tab === 'voices' ? settings.voices.filter(v => v.providerId === providerId) : settings.providers.filter(p => p.kind === tab)
}

function createEntry(tab: Tab, providerId: string): Entry {
  if (tab !== 'voices') return newProvider(tab)
  return { id: crypto.randomUUID(), name: '', voiceId: '', speed: 1, providerId }
}

function firstEntry(settings: Settings, tab: Tab, providerId: string, exclude?: string): Entry {
  const items = entries(settings, tab, providerId).filter(item => item.id !== exclude)
  const current = tab === 'llm' && items.find(p => p.id === settings.llmId)
  const tts = tab === 'tts' && items.find(p => p.id === providerId)
  return current || tts || items[0] || createEntry(tab, providerId)
}

function checkedEntry(entry: Entry, tts: Provider[]): Entry {
  const name = entry.name.trim()
  if ('kind' in entry) {
    if (!name) throw new Error('请填写配置名称。')
    const provider = { ...entry, name, model: entry.model.trim(), url: entry.url.trim(), path: entry.path.trim() }
    if (provider.kind === 'tts') {
      if (!provider.tagLibrary?.trim()) provider.tagLibrary = ''
      if (provider.mode !== 'custom') provider.tagMode = 'inline'
    }
    validateProvider(provider)
    return provider
  }
  if (!name) throw new Error('请填写音色名称。')
  if (!tts.some(p => p.id === entry.providerId)) throw new Error('请选择可用的 TTS 配置。')
  if (!entry.voiceId.trim()) throw new Error('请填写服务商提供的 Voice ID。')
  if (!(entry.speed >= 0.1 && entry.speed <= 5)) throw new Error('语速范围为 0.1 至 5 倍。')
  return { ...entry, name, voiceId: entry.voiceId.trim() }
}

export function SettingsPanel({ settings, initialTab, onChange, onClose, onPlay }: SettingsPanelProps) {
  const panel = useRef<HTMLDivElement>(null)
  const tts = settings.providers.filter(p => p.kind === 'tts')
  const [selectedTtsId, setSelectedTtsId] = useState(() => tts[0]?.id ?? '')
  const [draft, setDraft] = useState(() => firstEntry(settings, initialTab, selectedTtsId))
  // undefined 保留原密钥，空字符串只由明确的清空操作产生。
  const [apiKey, setApiKey] = useState<string>()
  const [testVoice, setTestVoice] = useState('')
  const [sample, setSample] = useState('窗外的雨停了。她合上书，听见远处传来一声汽笛。')
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState<Action>()
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>()
  const [confirm, setConfirm] = useState<{ text: string; label: string; run: () => void }>()
  const [catalog, setCatalog] = useState<CatalogItem[]>([])

  const tab = 'kind' in draft ? draft.kind : 'voices'
  const selectedTts = tts.find(p => p.id === selectedTtsId) ?? tts[0]
  const providerId = selectedTts?.id ?? ''
  const items = entries(settings, tab, providerId)
  const saved = items.find(item => item.id === draft.id)
  const needsTts = tab === 'voices' && !selectedTts
  const noun = tab === 'voices' ? '音色' : '配置'
  const key = apiKey === '' ? '' : apiKey?.trim() || undefined

  function open(entry: Entry) {
    if ('kind' in entry && entry.kind === 'tts' && tts.some(p => p.id === entry.id)) setSelectedTtsId(entry.id)
    setDraft(entry)
    setApiKey(undefined)
    setTestVoice('')
    setCatalog([])
    setDirty(false)
    setConfirm(undefined)
    setFeedback(undefined)
  }

  function leave(run: () => void) {
    if (dirty) setConfirm({ text: '有尚未保存的修改，确定放弃吗？', label: '放弃修改', run })
    else run()
  }

  function edit(entry: Entry) {
    if ('kind' in entry && 'kind' in draft && (entry.mode !== draft.mode || entry.url !== draft.url)) {
      setCatalog([])
    }
    setDraft(entry)
    setConfirm(undefined)
    setFeedback(undefined)
    setDirty(true)
  }

  async function perform(action: Action, run: () => Promise<string>) {
    if (busy) return
    setBusy(action)
    setFeedback(undefined)
    setConfirm(undefined)
    try {
      const text = await run()
      setFeedback({ text })
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error)
      setFeedback({ text: text || '操作失败，请重试。', error: true })
    } finally {
      setBusy(undefined)
    }
  }

  function importLibrary(file: File) {
    if (!('kind' in draft) || draft.kind !== 'tts') return
    return perform('import', async () => {
      if (!/\.(txt|md)$/i.test(file.name)) throw new Error('请选择 .txt 或 .md 文件。')
      let text: string
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
      } catch {
        throw new Error('读取失败，请确认文件可访问且使用 UTF-8 编码。')
      }
      if (!text.trim()) throw new Error('文件为空，已保留原标签库。')
      validateLibrary(text)
      edit({ ...draft, tagLibrary: text })
      return `已导入 ${file.name}，保存配置后生效。`
    })
  }

  function fetchModels() {
    if (!('kind' in draft)) return
    return perform('models', async () => {
      const provider = { ...draft, url: draft.url.trim(), model: draft.model.trim() }
      const list = await window.studio.models({ provider, key })
      setCatalog(list)
      return `已获取 ${list.length} 个可用模型。`
    })
  }

  function save() {
    return perform('save', async () => {
      const entry = checkedEntry(draft, tts)
      if ('kind' in entry) {
        await onChange({ type: 'provider', provider: entry, key })
        if (entry.kind === 'tts') setSelectedTtsId(entry.id)
        setDraft({ ...entry, hasKey: key === undefined ? entry.hasKey : !!key })
        setApiKey(undefined)
      } else {
        await onChange({ type: 'voice', voice: entry })
        setDraft(entry)
      }
      setDirty(false)
      return `${noun}已保存。`
    })
  }

  function test() {
    return perform('test', async () => {
      const entry = checkedEntry(draft, tts)
      if ('kind' in entry) {
        if (entry.kind === 'tts' && !testVoice.trim()) {
          throw new Error(entry.mode === 'gptsovits' ? '测试 GPT-SoVITS 时请填写测试用参考音频路径。' : '测试 TTS 时请填写测试用 Voice ID。')
        }
        const result = await window.studio.test(entry, key, testVoice.trim())
        if (typeof result === 'string') return result ? `连接成功：${result}` : '连接成功。'
        if (panel.current) onPlay(result, `${entry.name} · 连接测试`)
        return '连接成功，已生成测试音频。'
      }
      if (!sample.trim()) throw new Error('请输入试听文本。')
      const preview = await window.studio.preview(entry, sample.trim())
      if (panel.current) onPlay(preview, `${entry.name} · 试听`)
      return '试听音频已生成。'
    })
  }

  function remove(entry: Entry) {
    const count = settings.voices.filter(v => v.providerId === entry.id).length
    const usage = tab === 'tts' && count ? `有 ${count} 个音色正在使用此配置。` : ''
    setConfirm({
      text: `确定删除${noun}“${entry.name}”吗？${usage}`, label: '确认删除',
      run: () => perform('remove', async () => {
        await onChange({ type: tab === 'voices' ? 'removeVoice' : 'removeProvider', id: entry.id })
        open(firstEntry(settings, tab, providerId, entry.id))
        return `${noun}已删除。`
      })
    })
  }

  return <div className="vn-settings" ref={panel}>
    <header className="vn-s-header">
      <h2><Settings2 size={20} />设置</h2>
      <nav aria-label="设置分类">
        {tabs.map(({ id, name, tag, icon: Icon }) => <button type="button" key={id} disabled={!!busy}
          aria-current={id === tab ? 'page' : undefined}
          onClick={() => id !== tab && leave(() => open(firstEntry(settings, id, providerId)))}>
          <Icon size={17} />{name}{tag && <span>{tag}</span>}
        </button>)}
      </nav>
      <button type="button" className="vn-s-close" aria-label="关闭设置" onClick={() => leave(onClose)}><X size={20} /></button>
    </header>
    <div className="vn-s-body">
      <aside>
        {tab === 'voices' && selectedTts && <label className="vn-s-voice-provider">TTS 配置
          <select value={providerId} disabled={!!busy} onChange={e => {
            const id = e.target.value
            leave(() => {
              setSelectedTtsId(id)
              open(firstEntry(settings, 'voices', id))
            })
          }}>
            {tts.map(p => <option key={p.id} value={p.id}>{p.name} · {p.model || modeName(p.mode)}</option>)}
          </select>
        </label>}
        <div className="vn-s-list-head">
          <strong>{noun}列表 <span>{items.length}</span></strong>
          <select aria-label={`切换${noun}`} value={draft.id} disabled={!!busy}
            onChange={e => {
              const item = items.find(i => i.id === e.target.value)
              if (item) leave(() => open(item))
            }}>
            {!saved && <option value={draft.id}>新建{noun}</option>}
            {items.map(item => <option key={item.id} value={item.id}>{item.name}{tab === 'llm' && item.id === settings.llmId ? '（当前）' : ''}</option>)}
          </select>
          <button type="button" className="vn-s-link" disabled={!!busy || !saved || needsTts}
            onClick={() => leave(() => open(createEntry(tab, providerId)))}><Plus size={16} />新建{noun}</button>
        </div>
        <div className="vn-s-items">
          {!saved && !needsTts && <div className="vn-s-item vn-s-new">
            <strong>{draft.name || `新建${noun}`}</strong><small>尚未保存</small>
          </div>}
          {items.map(item => <button type="button" className="vn-s-item" key={item.id} disabled={!!busy}
            aria-current={draft.id === item.id ? 'true' : undefined}
            onClick={() => draft.id !== item.id && leave(() => open(item))}>
            <strong>{item.name}</strong>
            {tab === 'llm' && item.id === settings.llmId && <span><Check size={13} />当前</span>}
            {'kind' in item && item.kind === 'tts' && item.tagLibrary?.trim() && <span>已绑定标签库</span>}
            <small>{'kind' in item ? item.model || modeName(item.mode) : `${item.voiceId} · ${item.speed} 倍`}</small>
          </button>)}
        </div>
      </aside>
      <form key={draft.id} noValidate aria-busy={!!busy} onSubmit={e => {
        e.preventDefault()
        if (!confirm && !needsTts) void save()
      }} onChange={() => { setConfirm(undefined); setFeedback(undefined) }}>
        <div className="vn-s-title">
          <h3>{saved ? '编辑' : '新建'}{noun}</h3>
          {tab === 'llm' && saved && (settings.llmId === saved.id
            ? <span className="vn-s-current"><Check size={15} />当前使用</span>
            : <button type="button" className="vn-s-link" disabled={!!busy} onClick={() => perform('select', async () => {
              await onChange({ type: 'selectLLM', id: saved.id })
              return `已将“${saved.name}”设为当前语言模型。`
            })}>{busy === 'select' ? '切换中…' : '设为当前模型'}</button>)}
          {saved && <button type="button" className="vn-s-delete" disabled={!!busy} onClick={() => remove(saved)}>
            <Trash2 size={15} />{busy === 'remove' ? '删除中…' : '删除'}
          </button>}
        </div>
        <div className="vn-s-scroll">
          {needsTts ? <div className="vn-s-empty">
            <AudioLines size={32} />
            <strong>先添加语音合成服务</strong>
            <p>保存一项 TTS 配置后，就能为角色添加音色并试听。</p>
            <button type="button" className="vn-s-primary" disabled={!!busy} onClick={() => open(firstEntry(settings, 'tts', providerId))}>去配置 TTS</button>
          </div> : <fieldset disabled={!!busy}>
            {'kind' in draft
              ? <ProviderFields provider={draft} onEdit={edit} onImport={importLibrary} apiKey={apiKey} onKey={value => { setApiKey(value); setDirty(true) }}
                  testVoice={testVoice} onTestVoice={setTestVoice}
                  catalog={catalog} loadingModels={busy === 'models'} onFetchModels={() => void fetchModels()} />
              : <VoiceFields voice={draft} provider={selectedTts} onEdit={edit} text={sample} onText={setSample} />}
          </fieldset>}
        </div>
        {confirm ? <div className="vn-s-confirm" role="alert">
          <span>{confirm.text}</span>
          <button type="button" className="vn-s-outline" onClick={() => setConfirm(undefined)}>取消</button>
          <button type="button" className="vn-s-danger" onClick={confirm.run}>{confirm.label}</button>
        </div> : <>
          {feedback && <div className={`vn-s-feedback${feedback.error ? ' vn-s-error' : ''}`} role={feedback.error ? 'alert' : 'status'}>
            {feedback.error ? <CircleAlert size={16} /> : <Check size={16} />}<span>{feedback.text}</span>
          </div>}
          {!needsTts && <footer>
            <button className="vn-s-outline" type="button" disabled={!!busy} onClick={test}>
              {tab === 'voices' ? <Play size={15} /> : <Plug size={16} />}
              {tab === 'voices' ? busy === 'test' ? '合成中…' : '试听' : busy === 'test' ? '测试中…' : '测试连接'}
            </button>
            <small>{tab === 'voices' ? '试听' : '测试'}会调用服务，可能产生费用。</small>
            <button type="submit" className="vn-s-primary" disabled={!!busy}>{busy === 'save' ? '保存中…' : `保存${noun}`}</button>
          </footer>}
        </>}
      </form>
    </div>
  </div>
}
