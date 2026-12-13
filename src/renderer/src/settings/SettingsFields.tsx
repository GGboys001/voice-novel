import { useRef } from 'react'
import { exampleLibrary } from '../../../shared/direction'
import { canListModels, modeName, modes, supportsKind, withMode } from '../../../shared/providers'
import { ChevronRight, RefreshCw } from 'lucide-react'
import type { CatalogItem, Mode, Provider, Voice } from '../../../shared/types'

const endpointOf = (kind: Provider['kind']) => kind === 'llm' ? 'chat/completions' : 'audio/speech'

/** 各接入方式下地址字段的标题、说明和占位示例 */
function addressInfo(p: Provider): { label: string; hint: string; placeholder: string } {
  const endpoint = endpointOf(p.kind)
  switch (p.mode) {
    case 'anthropic':
      return { label: '接口地址（Base URL）', hint: '填写基础地址（如 https://api.anthropic.com），会自动追加 /v1/messages。', placeholder: 'https://api.anthropic.com' }
    case 'gemini':
      return { label: '接口地址（Base URL）', hint: '填写含版本的地址（如 https://generativelanguage.googleapis.com/v1beta），会自动追加 /models/模型:generateContent。', placeholder: 'https://generativelanguage.googleapis.com/v1beta' }
    case 'ollama':
      return { label: '服务地址', hint: '本机 Ollama 默认 http://127.0.0.1:11434，会自动追加 /api/chat。', placeholder: 'http://127.0.0.1:11434' }
    case 'gptsovits':
      return { label: '服务地址', hint: 'GPT-SoVITS v2 默认 http://127.0.0.1:9880，会自动追加 /tts。', placeholder: 'http://127.0.0.1:9880' }
    case 'custom':
      return { label: '完整请求 URL', hint: '填写完整的 POST 地址，不会自动追加路径。', placeholder: `https://api.example.com/v1/${endpoint}` }
    default:
      return { label: '接口地址（Base URL）', hint: `填写含 /v1 的基础地址，或以 /${endpoint} 结尾的完整地址。`, placeholder: 'https://api.openai.com/v1' }
  }
}

interface ProviderFieldsProps {
  provider: Provider
  onEdit: (provider: Provider) => void
  apiKey: string | undefined
  onKey: (key: string | undefined) => void
  testVoice: string
  onTestVoice: (id: string) => void
  onImport: (file: File) => void
  catalog: CatalogItem[]
  loadingModels: boolean
  onFetchModels: () => void
}

export function ProviderFields({
  provider: p, onEdit, apiKey, onKey, testVoice, onTestVoice, onImport, catalog, loadingModels, onFetchModels
}: ProviderFieldsProps) {
  const fileInput = useRef<HTMLInputElement>(null)
  const library = p.tagLibrary ?? ''
  const enabled = !!library.trim()
  const llm = p.kind === 'llm'
  const custom = p.mode === 'custom'
  const local = p.mode === 'ollama' || p.mode === 'gptsovits'
  const needsModel = p.mode !== 'gptsovits'
  const address = addressInfo(p)
  const modeHint = modes.find(m => m.id === p.mode)?.hint
  const edit = (fields: Partial<Provider>) => onEdit({ ...p, ...fields })
  const current = catalog.find(m => m.id === p.model)

  return <>
    <div className="vn-s-pair">
      <label>配置名称
        <input value={p.name} maxLength={100} onChange={e => edit({ name: e.target.value })} />
      </label>
      <label>接入方式
        <select value={p.mode} onChange={e => onEdit(withMode(p, e.target.value as Mode))}>
          {modes.filter(m => supportsKind(m.id, p.kind)).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
      </label>
    </div>
    <small className="vn-s-hint">当前方式：{modeHint}。切换方式会重置地址、模型和请求模板。</small>
    <label>{address.label}
      <input type="url" spellCheck={false} value={p.url} maxLength={4096} placeholder={address.placeholder}
        onChange={e => edit({ url: e.target.value })} />
      <small>{address.hint}</small>
    </label>
    <div className="vn-s-key">
      <label>API Key
        <input type="password" autoComplete="new-password" maxLength={12000} spellCheck={false}
          value={apiKey ?? ''} disabled={apiKey === ''}
          placeholder={apiKey === '' ? '保存后清空密钥' : p.hasKey ? '已保存，留空保留原密钥' : local ? '本地服务通常无需鉴权，可留空' : '无需鉴权时可留空'}
          onChange={e => onKey(e.target.value || undefined)} />
      </label>
      {p.hasKey && <label className="vn-s-clear">
        <input type="checkbox" checked={apiKey === ''} onChange={e => onKey(e.target.checked ? '' : undefined)} />
        清空已存密钥
      </label>}
    </div>
    {needsModel ? <div className="vn-s-pair vn-s-model">
      <label>模型 ID
        <div className="vn-s-model-row">
          <input spellCheck={false} value={p.model} maxLength={500}
            placeholder={custom ? '模板不使用 $model 时可留空' : p.mode === 'ollama' ? '例如 qwen2.5:7b' : p.mode === 'gemini' ? '例如 gemini-2.5-flash' : llm ? 'gpt-4o-mini' : 'tts-1'}
            onChange={e => edit({ model: e.target.value })} />
          {canListModels(p.mode) && <button type="button" className="vn-s-outline" disabled={loadingModels} onClick={onFetchModels}>
            <RefreshCw size={14} />{loadingModels ? '获取中…' : '获取模型列表'}
          </button>}
        </div>
        {catalog.length > 0 && <select aria-label="从模型列表中选择" value={current ? p.model : ''}
          onChange={e => e.target.value && edit({ model: e.target.value })}>
          <option value="">从列表中选择（共 {catalog.length} 个）</option>
          {catalog.map(m => <option key={m.id} value={m.id}>{m.name && m.name !== m.id ? `${m.id} · ${m.name}` : m.id}</option>)}
        </select>}
      </label>
      <label>超时（秒）
        <input type="number" min={1} max={1800} value={p.timeout || ''} onChange={e => edit({ timeout: Number(e.target.value) })} />
      </label>
    </div> : <label>超时（秒）
      <input type="number" min={1} max={1800} value={p.timeout || ''} onChange={e => edit({ timeout: Number(e.target.value) })} />
    </label>}
    {p.mode === 'gptsovits' && <>
      <small className="vn-s-hint">此服务用参考音频克隆音色：在「音色管理」登记音色时，Voice ID 填写服务器上的参考音频路径。</small>
      <div className="vn-s-triple">
        <label>参考文本（可选）
          <input value={p.refText ?? ''} maxLength={2000} placeholder="参考音频里说的话" onChange={e => edit({ refText: e.target.value })} />
        </label>
        <label>参考语言
          <input value={p.refLang ?? ''} maxLength={20} placeholder="zh" onChange={e => edit({ refLang: e.target.value })} />
        </label>
        <label>文本语言
          <input value={p.textLang ?? ''} maxLength={20} placeholder="zh" onChange={e => edit({ textLang: e.target.value })} />
        </label>
      </div>
    </>}
    {!llm && <section className="vn-s-template vn-s-library">
      <div className="vn-s-tools">
        <strong>语音标签库</strong>
        <small role="status">{enabled ? '保存后启用' : '空库 · 不补标'} · {library.length} / 20000</small>
      </div>
      <small>自由编写指导语，再按每行一个「[标签] 描述」列出服务支持的标签。仅绑定此 TTS，保存后分析和配音自动补标会调用当前语言模型（LLM），可能产生费用。</small>
      <small>标签名为 1–80 字，不可重复，不能含方括号、控制符或首尾空格。</small>
      <textarea aria-label="语音标签库" rows={6} maxLength={20000} value={library} spellCheck={false}
        placeholder={'只在对话中使用，避免连续标注。\n[轻笑] 笑着说'} onChange={e => edit({ tagLibrary: e.target.value })} />
      <div className="vn-s-tools">
        <button type="button" className="vn-s-link" onClick={() => edit({ tagLibrary: exampleLibrary })}>载入示例</button>
        <input hidden type="file" accept=".txt,.md" ref={fileInput} onChange={e => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) onImport(file)
        }} />
        <button type="button" className="vn-s-outline" onClick={() => fileInput.current?.click()}>导入 TXT / MD</button>
        <button type="button" className="vn-s-outline" disabled={!library} onClick={() => edit({ tagLibrary: '' })}>清空</button>
      </div>
      <small>示例和 UTF-8 文件会替换编辑区内容。清空后保存即可停用。</small>
      <label>标签传递方式
        <select disabled={!enabled || !custom} value={custom ? p.tagMode ?? 'inline' : 'inline'}
          onChange={e => edit({ tagMode: e.target.value as Provider['tagMode'] })}>
          <option value="inline">行内标签 · $text 传带标签文本</option>
          <option value="fields">独立字段 · $text 保留原文</option>
        </select>
      </label>
      {!custom && <small>如需独立字段，请将接入方式改为「自定义 HTTP」。</small>}
    </section>}
    {custom && <>
      <div className="vn-s-template">
        <strong>请求模板</strong>
        <small>变量写在双引号内：<code>$model</code> 模型、<code>$key</code> 密钥、{llm
          ? <><code>$system</code> 系统提示、<code>$prompt</code> 用户提示</>
          : <><code>$text</code> 文本、<code>$voice</code> 音色 ID、<code>$speed</code> 语速</>}。请勿直接写入密钥。</small>
        {!llm && <small>在请求体中按服务商要求映射字段：<code>$raw</code> 原文、<code>$marked</code> 带方括号标签的文本；<code>$tone</code> 语气、<code>$emotion</code> 情绪、<code>$paralanguage</code> 副语言各传一个不含方括号的标签名，未标注时为空字符串。</small>}
        <details>
          <summary><ChevronRight size={15} />查看请求与响应示例</summary>
          <pre>{`请求头\n{"Authorization": "Bearer $key"}\n\n请求体\n${llm
            ? '{\n  "model": "$model",\n  "messages": [\n    {"role": "system", "content": "$system"},\n    {"role": "user", "content": "$prompt"}\n  ]\n}\n\n响应 {"choices":[{"message":{"content":"示例文本"}}]}\n提取路径 choices.0.message.content'
            : '{\n  "model": "$model",\n  "input": "$text",\n  "voice": "$voice",\n  "speed": "$speed"\n}\n\nBase64 响应 {"data":{"audio":"SUQz..."}}\n提取路径 data.audio\n\nURL 响应 {"data":{"url":"https://example.com/audio.mp3"}}\n提取路径 data.url'}`}</pre>
        </details>
      </div>
      <label>请求头（JSON）
        <textarea className="vn-s-code" spellCheck={false} rows={3} value={p.headers} maxLength={16000}
          placeholder="{}" onChange={e => edit({ headers: e.target.value })} />
      </label>
      <label>请求体（JSON）
        <textarea className="vn-s-code" spellCheck={false} rows={7} value={p.body} maxLength={100000}
          onChange={e => edit({ body: e.target.value })} />
      </label>
      <div className="vn-s-pair">
        <label>请求体编码
          <select value={p.encoding ?? 'json'} onChange={e => edit({ encoding: e.target.value as Provider['encoding'] })}>
            <option value="json">JSON</option>
            <option value="form">表单（application/x-www-form-urlencoded）</option>
          </select>
          <small>只接受表单参数的服务请选「表单」，各字段须为字符串、数字或布尔值。</small>
        </label>
        {!llm && <label>原始 PCM 采样率（可选）
          <input type="number" min={8000} max={192000} step={1000} value={p.rawRate ?? ''} placeholder="留空自动识别"
            onChange={e => edit({ rawRate: e.target.value ? Number(e.target.value) : undefined })} />
          <small>服务返回无文件头的 16 位单声道 PCM 时填写，例如 24000；带 WAV/MP3 头的音频请留空。</small>
        </label>}
      </div>
      {!llm && <label>音频响应格式
        <select value={p.response} onChange={e => edit({ response: e.target.value as Provider['response'] })}>
          <option value="binary">二进制音频</option>
          <option value="base64">JSON 中的 Base64 音频</option>
          <option value="url">JSON 中的音频 URL</option>
        </select>
      </label>}
      {(llm || p.response !== 'binary') && <label>{llm ? '文本提取路径' : '音频提取路径'}
        <input spellCheck={false} maxLength={500} value={p.path}
          placeholder={llm ? 'choices.0.message.content' : p.response === 'url' ? 'data.url' : 'data.audio'}
          onChange={e => edit({ path: e.target.value })} />
        {llm && <small>用点号分隔字段，数组从 0 开始。直接返回文本时留空。</small>}
      </label>}
    </>}
    {!llm && <label>{p.mode === 'gptsovits' ? '测试用参考音频路径' : '测试用 Voice ID'}
      <input spellCheck={false} maxLength={1024} value={testVoice}
        placeholder={p.mode === 'gptsovits' ? '例如 /data/ref/lin.wav，仅测试连接时填写，不随配置保存' : '例如 alloy，仅测试连接时填写，不随配置保存'}
        onChange={e => onTestVoice(e.target.value)} />
    </label>}
  </>
}

interface VoiceFieldsProps {
  voice: Voice
  providers: Provider[]
  onEdit: (voice: Voice) => void
  text: string
  onText: (text: string) => void
}

export function VoiceFields({ voice: v, providers, onEdit, text, onText }: VoiceFieldsProps) {
  const edit = (fields: Partial<Voice>) => onEdit({ ...v, ...fields })
  const provider = providers.find(p => p.id === v.providerId)
  const clone = provider?.mode === 'gptsovits'
  return <>
    <div className="vn-s-pair">
      <label>音色名称
        <input value={v.name} maxLength={100} placeholder="例如 温柔女声" onChange={e => edit({ name: e.target.value })} />
      </label>
      <label>语音合成服务（TTS）
        <select value={v.providerId} onChange={e => edit({ providerId: e.target.value })}>
          {!providers.some(p => p.id === v.providerId) && <option value={v.providerId} disabled>请选择 TTS 配置</option>}
          {providers.map(p => <option key={p.id} value={p.id}>{p.name} · {p.model || modeName(p.mode)}</option>)}
        </select>
      </label>
    </div>
    <label>{clone ? '参考音频路径（服务器上的路径）' : 'Voice ID'}
      <input value={v.voiceId} spellCheck={false} maxLength={1024}
        placeholder={clone ? '填写服务端可访问的参考音频路径，例如 /data/ref/lin.wav' : '填写服务商提供的音色 ID，例如 alloy'}
        onChange={e => edit({ voiceId: e.target.value })} />
      {clone && <small>此服务按参考音频克隆音色，不同角色请登记不同的参考音频。</small>}
    </label>
    <div className="vn-s-speed">
      <label>语速
        <input type="range" min={0.1} max={5} step={0.05} value={v.speed} aria-valuetext={`${v.speed} 倍`}
          onChange={e => edit({ speed: Number(e.target.value) })} />
      </label>
      <input type="number" aria-label="语速倍数" min={0.1} max={5} step={0.05} value={v.speed || ''}
        onChange={e => edit({ speed: Number(e.target.value) })} /> 倍
    </div>
    <label>试听文本
      <textarea rows={4} maxLength={200} value={text} onChange={e => onText(e.target.value)} />
      <small>按当前音色和语速试听，不会改动小说正文。</small>
    </label>
  </>
}
