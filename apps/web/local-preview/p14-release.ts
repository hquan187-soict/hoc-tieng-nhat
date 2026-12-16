import { createHash } from 'node:crypto'
import { answerKey, verifyPack } from '@htn/content'
import type { ContentEntry } from '@htn/content'
import { jlptSkills, mockQuestionRevision } from '../src/jlpt.ts'
import type { MockRelease, MockSet } from '../src/jlpt.ts'

type Item = Omit<MockSet['items'][number], 'source' | 'recording'> & { entryId: string; trackId?: string }
type SetDraft = Omit<MockSet, 'items'> & { items: Item[] }
type Pack = { schemaVersion: 1; version: number; generation: number; payload: string; bytes: number; sha256: string }
type Candidate = {
  manifest: { version: number; packs: { bytes: number; sha256: string }[];
    sets: { draft: SetDraft; reviewSha256: string }[]; tracks: { id: string; sha256: string; credit: string; license: 'FIXTURE' }[] }
  packs: Pack[]
  media: Record<string, Uint8Array>
}

const hash = (input: string | Uint8Array) => createHash('sha256').update(input).digest('hex')
const token = /^[a-z0-9][a-z0-9-]{0,63}$/i
const route = '/__p14-fixture-release/'

function unique(ids: string[]) { return new Set(ids).size === ids.length }

async function verify(candidate: Candidate) {
  const { manifest, packs, media } = candidate
  const { version } = manifest
  if (!Number.isSafeInteger(version) || version <= 0 || packs.length < 2 ||
      packs.length !== manifest.packs.length || !manifest.sets.length) throw new Error('MANIFEST_MISMATCH')
  const entries = (await Promise.all(packs.map(async (envelope, i) => {
    if (envelope.version !== version || envelope.sha256 !== manifest.packs[i].sha256 || envelope.bytes !== manifest.packs[i].bytes) {
      throw new Error('MANIFEST_MISMATCH')
    }
    return (await verifyPack(envelope)).pack.entries
  }))).flat()
  const senses = entries.flatMap((entry) => entry.senses)
  const entriesById = new Map(entries.map((entry) => [entry.id, entry]))
  if (entriesById.size !== entries.length || !unique(senses.map((sense) => sense.id)) ||
      !unique(senses.map((sense) => sense.unitId)) || !unique(entries.flatMap((entry) => entry.questions ?? []).map((q) => q.id))) {
    throw new Error('DUPLICATE_RELEASE_ID')
  }

  const tracks = new Map<string, Uint8Array>()
  for (const track of manifest.tracks) {
    const bytes = media[track.id]
    if (!token.test(track.id) || tracks.has(track.id) || track.license !== 'FIXTURE' ||
        !track.credit.trim() || !bytes?.byteLength || hash(bytes) !== track.sha256) throw new Error('MEDIA_MISMATCH')
    tracks.set(track.id, bytes)
  }
  if (Object.keys(media).length !== tracks.size) throw new Error('MEDIA_MISMATCH')
  const usedTracks = new Set<string>()
  const sets = manifest.sets.map(({ draft, reviewSha256 }): MockSet => {
    if (hash(JSON.stringify(draft)) !== reviewSha256) throw new Error('MOCK_REVIEW_REQUIRED')
    if (!token.test(draft.id) || !/^r[1-9]\d*$/.test(draft.revision) || !draft.items.length || !unique(draft.items.map((item) => item.id))) {
      throw new Error('INVALID_MOCK_SET')
    }
    const skills = ['recall', 'grammar', 'reading', 'listening']
    let previousSkill = -1
    return { id: draft.id, level: draft.level, revision: draft.revision, items: draft.items.map(({ entryId, trackId, ...item }) => {
      const skill = skills.indexOf(item.skill)
      const entry = entriesById.get(entryId)
      if (skill < 0 || skill < previousSkill || !Object.hasOwn(jlptSkills, item.skill) || !token.test(item.id) ||
          !entry || entry.level !== draft.level || !item.prompt.trim() || !item.explanation.trim() ||
          item.options.length !== 3 || item.options.some((option) => !answerKey(option)) ||
          !unique(item.options.map(answerKey)) || ![0, 1, 2].includes(item.correct) || 'recording' in item || 'source' in item ||
          (item.skill === 'reading' && !item.passage?.trim()) ||
          (item.skill === 'listening' ? !item.audio?.trim() || !trackId || !tracks.has(trackId) || usedTracks.has(trackId)
            : trackId !== undefined || item.audio !== undefined)) throw new Error('INVALID_MOCK_ITEM')
      previousSkill = skill
      if (trackId) usedTracks.add(trackId)
      return { ...item, source: entry.source, ...(trackId && { recording: `${route}${version}/audio/${trackId}` }) }
    }) }
  })
  if (!unique(sets.map((set) => set.id)) || usedTracks.size !== tracks.size) throw new Error('INVALID_MOCK_MANIFEST')
  return { version, sets, tracks, manifest, entries }
}

export type ActiveFixture = MockRelease & {
  generation: number
  packCount: number
  tracks: Candidate['manifest']['tracks']
}

type Verified = Awaited<ReturnType<typeof verify>>

export function fixtureReleaseStore() {
  const archive = new Map<number, Verified>()
  const corrections = new Map<string, string>()
  let active: number | undefined
  let previous: number | undefined
  let generation = 0
  let latestVersion = 0

  function read(version = active): ActiveFixture | undefined {
    const release = version === undefined ? undefined : archive.get(version)
    return release && { version: release.version, sets: structuredClone(release.sets),
      generation, packCount: release.manifest.packs.length, tracks: structuredClone(release.manifest.tracks),
      invalidated: [...corrections.keys()] }
  }

  return {
    read,
    audio(version: number, id: string) {
      return archive.get(version)?.tracks.get(id)?.slice()
    },
    async preview(candidate: Candidate) {
      const result = await verify(structuredClone(candidate))
      return { generation, version: result.version, entries: result.entries.length,
        sets: result.sets.length, packs: result.manifest.packs.length }
    },
    async activate(candidate: Candidate, expected: number) {
      if (expected !== generation) throw new Error('RELEASE_CONFLICT')
      const next = await verify(structuredClone(candidate))
      if (generation !== expected || next.version <= latestVersion) throw new Error('RELEASE_CONFLICT')
      archive.set(next.version, next)
      latestVersion = next.version
      previous = active
      active = next.version
      generation++
      return read()!
    },
    rollback(expected: number) {
      if (expected !== generation || previous === undefined) throw new Error('RELEASE_CONFLICT')
      active = previous
      previous = undefined
      generation++
      return read()!
    },
    correct(oldVersion: number, setId: string, questionId: string) {
      const oldSet = archive.get(oldVersion)?.sets.find(({ id }) => id === setId)
      const next = active === undefined ? undefined : archive.get(active)
      const nextSet = next?.sets.find(({ id }) => id === setId)
      const oldItem = oldSet?.items.find(({ id }) => id === questionId)
      const nextItem = nextSet?.items.find(({ id }) => id === questionId)
      if (!next || !oldSet || !nextSet || next.version <= oldVersion || oldSet.revision === nextSet.revision ||
          !oldItem || !nextItem || oldItem.correct === nextItem.correct) throw new Error('CORRECTION_REQUIRED')
      const key = mockQuestionRevision(oldVersion, oldSet, questionId)
      if (corrections.has(key)) return false
      corrections.set(key, mockQuestionRevision(next.version, nextSet, questionId))
      generation++
      return true
    },
  }
}

export const fixtureReleaseRoute = route

export function fixturePack(version: number, entries: ContentEntry[]): Pack {
  const payload = JSON.stringify({ schemaVersion: 1, version, entries })
  return { schemaVersion: 1, version, generation: version, payload, bytes: Buffer.byteLength(payload), sha256: hash(payload) }
}

export function fixtureCandidate(version: number, entries: ContentEntry[][], sets: SetDraft[], media: Record<string, Uint8Array>): Candidate {
  const packs = entries.map((rows) => fixturePack(version, rows))
  return { packs, media, manifest: { version,
    packs: packs.map(({ bytes, sha256 }) => ({ bytes, sha256 })),
    sets: sets.map((draft) => ({ draft, reviewSha256: hash(JSON.stringify(draft)) })),
    tracks: Object.entries(media).map(([id, bytes]) => ({ id, sha256: hash(bytes), credit: 'Tín hiệu kiểm tổng hợp', license: 'FIXTURE' })),
  } }
}
