import { isQuestion } from './exercises.ts'
import type { Question } from './exercises.ts'
export * from './exercises.ts'

export const PACK_BYTES = 512 * 1024
export const ENTRY_LIMIT = 200

export type ContentSense = { id: string; unitId: string; meaningKey: string; meaning: string }
export type ContentSource = { url: string; license: 'FIXTURE' | 'CC BY-SA 4.0' | 'ORIGINAL'; attribution: string }
export type ContentEntry = {
  id: string
  kind: 'vocabulary' | 'kanji' | 'grammar'
  visibility: 'public'
  text: string
  level: 'N5' | 'N4' | 'N3'
  readings: string[]
  romaji: string[]
  formation: string
  relatedIds: string[]
  source: ContentSource
  senses: ContentSense[]
  questions?: Question[]
}
export type ContentPack = { schemaVersion: 1; version: number; entries: ContentEntry[]; invalidQuestionRevisions?: string[] }
export type VerifiedContent = { generation: number; pack: ContentPack }

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function fields(value: Record<string, unknown>, names: string[]) {
  return Object.keys(value).length === names.length && names.every((name) => Object.hasOwn(value, name))
}

function text(value: unknown, limit: number, empty = false): value is string {
  return typeof value === 'string' && value.length <= limit && (empty || value.trim().length > 0)
}

function id(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(value)
}

function list(value: unknown, limit: number, item: (value: unknown) => boolean) {
  return Array.isArray(value) && value.length <= limit && value.every(item)
}

function isSource(value: unknown): value is ContentSource {
  return object(value) && fields(value, ['url', 'license', 'attribution']) &&
    text(value.attribution, 200) && text(value.url, 300) &&
    ((value.license === 'ORIGINAL' && value.url === 'content/grammar') ||
      (value.license === 'CC BY-SA 4.0' && ['https://www.edrdg.org/pub/Nihongo/JMdict_e.gz',
        'https://www.edrdg.org/pub/Nihongo/kanjidic2.xml.gz'].includes(value.url)) ||
      (value.license === 'FIXTURE' && /^https:\/\/fixtures\.example\.invalid\/[A-Za-z0-9/_-]+$/.test(value.url)))
}

function isSense(value: unknown): value is ContentSense {
  return object(value) && fields(value, ['id', 'unitId', 'meaningKey', 'meaning']) &&
    id(value.id) && id(value.unitId) && id(value.meaningKey) && text(value.meaning, 500)
}

function isEntry(value: unknown): value is ContentEntry {
  return object(value) && fields(value, ['id', 'kind', 'visibility', 'text', 'level', 'readings', 'romaji',
    'formation', 'relatedIds', 'source', 'senses', ...(Object.hasOwn(value, 'questions') ? ['questions'] : [])]) && id(value.id) &&
    (value.kind === 'vocabulary' || value.kind === 'kanji' || value.kind === 'grammar') &&
    value.visibility === 'public' && (value.level === 'N5' || value.level === 'N4' || value.level === 'N3') &&
    text(value.text, 120) && text(value.formation, 400, true) &&
    list(value.readings, 16, (reading) => text(reading, 80)) && list(value.romaji, 8, (reading) => text(reading, 80)) &&
    list(value.relatedIds, 12, id) && isSource(value.source) &&
    Array.isArray(value.senses) && value.senses.length > 0 && list(value.senses, 8, isSense)
}

export function validateImport(input: unknown) {
  if (!Array.isArray(input) || input.length > ENTRY_LIMIT) throw new Error('INVALID_ENTRIES')
  const entries: ContentEntry[] = []
  const issues: { row: number; code: string }[] = []
  let privateSkipped = 0
  for (const [index, row] of input.entries()) {
    if (object(row) && row.visibility === 'private') {
      privateSkipped++
      continue
    }
    if (isEntry(row) && (row.questions === undefined || list(row.questions, 24, (q) => isQuestion(q, row)))) entries.push(row)
    else issues.push({ row: index + 1, code: !object(row) || !object(row.source) || !row.source.license
      ? 'PROVENANCE_OR_LICENSE_REQUIRED' : 'INVALID_ENTRY' })
  }
  const ids = new Set(entries.map((entry) => entry.id))
  const questions = entries.flatMap((entry) => entry.questions ?? [])
  if (new Set(questions.map(({ id }) => id)).size !== questions.length) issues.push({ row: 0, code: 'DUPLICATE_QUESTION' })
  const senses = entries.flatMap((entry) => entry.senses)
  if (ids.size !== entries.length || new Set(senses.map((sense) => sense.id)).size !== senses.length ||
      new Set(senses.map((sense) => sense.unitId)).size !== senses.length) issues.push({ row: 0, code: 'DUPLICATE_ID' })
  if (entries.some((entry) => new Set(entry.senses.map((sense) => sense.meaningKey)).size !== entry.senses.length ||
      new Set(entry.relatedIds).size !== entry.relatedIds.length ||
      entry.relatedIds.some((related) => related === entry.id || !ids.has(related)))) {
    issues.push({ row: 0, code: 'INVALID_RELATION_OR_SENSE' })
  }
  if (!entries.length) issues.push({ row: 0, code: 'EMPTY_RELEASE' })
  return { entries, issues, privateSkipped }
}

export async function verifyPack(value: unknown): Promise<VerifiedContent> {
  if (!object(value) || value.schemaVersion !== 1 || !positiveInteger(value.generation) ||
      !positiveInteger(value.version) || typeof value.payload !== 'string' ||
      !positiveInteger(value.bytes) || value.bytes > PACK_BYTES || typeof value.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(value.sha256)) throw new Error('INVALID_PACK')
  const bytes = new TextEncoder().encode(value.payload)
  if (bytes.length !== value.bytes) throw new Error('INVALID_PACK_SIZE')
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  if (Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('') !== value.sha256) {
    throw new Error('INVALID_PACK_HASH')
  }
  const raw: unknown = JSON.parse(value.payload)
  if (!object(raw) || raw.schemaVersion !== 1 || raw.version !== value.version) throw new Error('INVALID_PACK_VERSION')
  const { entries, issues, privateSkipped } = validateImport(raw.entries)
  if (issues.length || privateSkipped) throw new Error('INVALID_PACK_ENTRIES')
  const invalidQuestionRevisions = value.invalidQuestionRevisions ?? []
  if (!Array.isArray(invalidQuestionRevisions) || !invalidQuestionRevisions.every((revision) =>
    typeof revision === 'string' && /^p06-[1-9][0-9]*-[a-z0-9][a-z0-9-]{0,63}$/.test(revision))) throw new Error('INVALID_PACK_REVISIONS')
  return { generation: value.generation, pack: { schemaVersion: 1, version: value.version, entries, invalidQuestionRevisions } }
}

function positiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

export function searchKey(value: string) {
  return value.normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g, (kana) => String.fromCharCode(kana.charCodeAt(0) - 0x60))
    .normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1').replaceAll('đ', 'd').normalize('NFC').trim()
}

export function findContent(entries: ContentEntry[], query: string) {
  const terms = searchKey(query).split(/\s+/).filter(Boolean)
  return entries.filter((entry) => {
    const key = searchKey([entry.text, ...entry.readings, ...entry.romaji, entry.formation,
      ...entry.senses.map((sense) => sense.meaning)].join(' '))
    return terms.every((term) => key.includes(term))
  })
}
