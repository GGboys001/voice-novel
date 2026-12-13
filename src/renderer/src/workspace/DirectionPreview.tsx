import type { Direction, Provider } from '../../../shared/types'

interface Props {
  provider: Provider
  direction?: Direction
  selected: boolean
  text: string
}

export function DirectionPreview({ provider, direction, selected, text }: Props) {
  if (!direction) {
    return selected ? <small className="vn-direction-note">{provider.name} · 配音前将自动标注语音标签</small> : null
  }
  const fields = [['语气', direction.tone], ['情绪', direction.emotion], ['副语言', direction.paralanguage]]
    .filter(([, value]) => value)
  const inline = direction.marked !== text
  return (
    <div className="vn-direction" title={`语音标签库：${provider.name}`}>
      {fields.map(([name, value]) => (
        <span key={name}><small>{name}</small>{value}</span>
      ))}
      {!fields.length && !inline && <small>自然朗读 · 无需标签</small>}
      {inline && (selected || !fields.length) && (
        <p><small>{provider.tagMode === 'fields' ? '标注参考' : '朗读稿'}</small>{direction.marked}</p>
      )}
    </div>
  )
}
