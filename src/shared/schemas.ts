import { z } from 'zod'

const id = z.string().max(100)
const name = z.string().trim().min(1).max(100)
export const text = z.string().max(12_000_000).refine(s => !!s.trim(), '请先填写小说正文')
const MODE = z.enum(['openai', 'anthropic', 'gemini', 'ollama', 'gptsovits', 'custom'])
export const provider = z.object({
  id: id.min(1), name, kind: z.enum(['tts', 'llm']), mode: MODE,
  url: z.string().trim().min(1).max(4096), model: z.string().trim().max(500), timeout: z.number().min(1).max(1800),
  headers: z.string().max(16000), body: z.string().max(100000), path: z.string().max(500),
  response: z.enum(['text', 'binary', 'base64', 'url']), hasKey: z.boolean(),
  tagLibrary: z.string().max(20000).optional(), tagMode: z.enum(['inline','fields']).optional(),
  rawRate: z.number().int().min(8000).max(192000).optional(),
  encoding: z.enum(['json', 'form']).optional(),
  refText: z.string().max(2000).optional(), refLang: z.string().trim().max(20).optional(), textLang: z.string().trim().max(20).optional()
})
export const voice = z.object({ id, name, providerId: id.min(1), voiceId: z.string().trim().min(1).max(1024), speed: z.number().min(0.1).max(5) })
export const key = z.string().trim().max(12000).optional()
const scope = z.object({chapterId: id.min(1).optional(), segmentId: id.min(1).optional(), onlyPending: z.boolean().optional(), failedOnly: z.boolean().optional()})
export const command = z.discriminatedUnion('type', [
  z.object({ type: z.literal('create'), title: name, text }),
  z.object({ type: z.literal(['open','chapter','removeVoice','removeProvider','selectLLM']), id: id.min(1) }),
  z.object({ type: z.literal(['removeBook','removeChapter','removeSegment']), id: id.min(1) }),
  z.object({ type: z.literal('role'), role: z.object({ id: id.min(1), name, aliases: z.array(name).max(100), voiceId: id, color: z.number().int().min(0).max(7) }) }),
  z.object({ type: z.literal('mergeRole'), from: id.min(1), into: id.min(1) }),
  z.object({ type: z.literal('line'), id: id.min(1), roleId: id, text: z.string().trim().min(1).max(20000), splitAt: z.number().int().positive().optional(), mergeNext: z.boolean().optional() }),
  z.object({ type: z.literal('provider'), provider, key }),
  z.object({ type: z.literal('voice'), voice }),
  z.object({ type: z.literal('annotate'), mode: z.enum(['speakers','tags','both']), scope }),
  z.object({ type: z.literal(['analyze','direct','synthesize']), scope }),
  z.object({ type: z.literal(['pause','resume','cancel','dismiss']) }),
  z.object({ type: z.literal('export'), scope, format: z.enum(['mp3','wav']), gapMs: z.number().int().min(0).max(5000), separate: z.boolean() })
])
