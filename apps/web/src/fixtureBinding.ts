import { isObject } from '@htn/contracts'
import { mockQuestionRevision } from './jlpt.ts'

// Local CMS fixture IDs only, never derive IDs for published learner events here.
export function listeningBinding(version: number, unit: string) {
  if (![1, 2, 3].includes(version)) throw new Error('INVALID_MANIFEST')
  const set = { id: 'p14-fixture-e08', revision: `r${version}`, level: 'N5' as const, items: [] }
  return { version, key: mockQuestionRevision(version, set, 'listening'),
    shortID: `e08-10000000-0000-4000-8000-00000000000${version}`, unit, mode: 'recognition' }
}

export function checkFixtureBinding(m: unknown, entries: unknown[]) {
  if (!isObject(m) || m.fixture !== true || m.schemaVersion !== 2 || typeof m.version !== 'number' ||
      !Array.isArray(m.sets) || !Array.isArray(m.tracks)) throw new Error('INVALID_MANIFEST')
  const rows = m.bindings
  const audio = m.sets.flatMap(set => set.items.filter((q: { skill: string }) => q.skill === 'listening')
    .map((q: { id: string; entryId: string }) => ({ set, q })))
  if (!audio.length && !m.tracks.length && (rows === undefined || (Array.isArray(rows) && !rows.length))) return
  if (audio.length !== 1 || m.tracks.length !== 1 || !Array.isArray(rows) || rows.length !== 1 ||
      !isObject(rows[0])) throw new Error('INVALID_BINDING')
  const [{ set, q }] = audio
  const matches = entries.filter(isObject).filter(e => e.id === q.entryId)
  const senses = matches[0]?.senses
  if (set.id !== 'p14-fixture-e08' || set.revision !== `r${m.version}` || q.id !== 'listening' ||
      q.entryId !== 'p14-synthetic-b' || matches.length !== 1 || !Array.isArray(senses) ||
      senses.length !== 1 || typeof senses[0]?.unitId !== 'string') throw new Error('INVALID_BINDING')
  const expected = listeningBinding(m.version, senses[0].unitId)
  if (Object.keys(rows[0]).length !== 5 || Object.entries(expected).some(([k, v]) => rows[0][k] !== v)) {
    throw new Error('INVALID_BINDING')
  }
}
