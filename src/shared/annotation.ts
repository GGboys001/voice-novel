import { resolveVoice, scopeLines } from './audio'
import { validDirection } from './direction'
import type { AnnotationMode, Book, Scope, Settings } from './types'

export function annotationTargets(book: Book, settings: Settings, scope: Scope, mode: AnnotationMode, forceTags = !!scope.segmentId) {
  const selected = scopeLines(book, scope)
  const speakers = selected.filter(line => mode !== 'tags' && !line.locked)
  const hasLibrary = selected.filter(line => mode !== 'speakers' && !!resolveVoice(book, settings, line)?.provider.tagLibrary?.trim())
  const tags = hasLibrary.filter(line => forceTags || !validDirection(book, settings, line))
  return { speakers, tags, withoutLibrary: mode === 'speakers' ? 0 : selected.length - hasLibrary.length }
}
