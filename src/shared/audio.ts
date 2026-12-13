import type { Book, Provider, Scope, Segment, Settings, Voice } from './types'

export function resolveVoice(book: Book, settings: Settings, line: Segment): { voice: Voice; provider: Provider } | undefined {
  if (!line.roleId) return
  const role = book.roles.find(r => r.id === line.roleId)
  if (!role?.voiceId) return
  const voice = settings.voices.find(v => v.id === role.voiceId)
  if (!voice?.providerId || !voice.voiceId.trim()) return
  const provider = settings.providers.find(p => p.id === voice.providerId && p.kind === 'tts')
  if (provider) return { voice, provider }
}

export function scopeLines(book: Book, scope: Scope): Segment[] {
  const lines: Segment[] = []
  for (const chapter of book.chapters) {
    if (scope.chapterId && chapter.id !== scope.chapterId) continue
    for (const line of chapter.segments) {
      if (scope.segmentId && line.id !== scope.segmentId) continue
      if (scope.onlyPending && line.roleId) continue
      if (scope.failedOnly && !line.error) continue
      lines.push(line)
    }
  }
  return lines
}

export function summarize(book: Book, settings: Settings, scope: Scope) {
  const lines = scopeLines(book, scope)
  const counts = { total: lines.length, pending: 0, unbound: 0, ready: 0, chars: 0, failed: 0 }
  const bound = new Map<string, boolean>()
  for (const line of lines) {
    if (line.audio) counts.ready++
    if (line.error) counts.failed++
    if (!line.roleId) {
      counts.pending++
      continue
    }
    if (!bound.has(line.roleId)) bound.set(line.roleId, !!resolveVoice(book, settings, line))
    if (!bound.get(line.roleId)) counts.unbound++
    else if (!line.audio || scope.segmentId) counts.chars += line.text.length
  }
  return counts
}
