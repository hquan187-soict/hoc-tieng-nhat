import { validMockChoices } from './mock-choices.ts'
import { verifyPack } from '@htn/content'
import { checkFixtureBinding } from '../src/fixtureBinding.ts'
import type { MockSet } from '../src/jlpt.ts'

type Header = { version: number; generation: number; packCount: number; manifestPayload: string; sha256: string }
type Draft = Omit<MockSet, 'items'> & { items: (MockSet['items'][number] & { entryId: string; trackId?: string })[] }

// Use the hashed draft, not the unhashed projection, to resolve the listening item and its unit.
export async function readWorkerSets(header: Header, load: (id: string) => Promise<{ body: string }>) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(header.manifestPayload))
  const digest = Array.from(new Uint8Array(bytes), v => v.toString(16).padStart(2, '0')).join('')
  if (digest !== header.sha256) throw new Error('MANIFEST_MISMATCH')
  const manifest = JSON.parse(header.manifestPayload)
  if (manifest.version !== header.version || !Number.isSafeInteger(header.version) ||
      !Array.isArray(manifest.packs) || manifest.packs.length !== header.packCount ||
      header.packCount < 2 || header.packCount > 64) throw new Error('INVALID_MANIFEST')
  const entries = new Map()
  for (const ref of manifest.packs) {
    if (typeof ref.id !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(ref.id)) throw new Error('INVALID_PACK')
    const { body } = await load(ref.id)
    const { pack } = await verifyPack({ schemaVersion: 1, generation: header.generation, version: header.version,
      bytes: ref.bytes, sha256: ref.sha256, payload: body })
    for (const entry of pack.entries) {
      if (entries.has(entry.id)) throw new Error('DUPLICATE_RELEASE_ID')
      entries.set(entry.id, entry)
    }
  }
  checkFixtureBinding(manifest, [...entries.values()])
  for (const set of manifest.sets as Draft[]) {
    if (!set.items.every(q => validMockChoices(q.options, q.correct))) throw new Error('INVALID_MOCK_ITEM')
  }
  return (manifest.sets as Draft[]).map(({ id, revision, level, items }) => ({
    id, revision, level, items: items.map(({ id, skill, prompt, options, correct, explanation, passage, audio, trackId, entryId }) => ({
      id, skill, prompt, options, correct, explanation, passage, audio, trackId, source: entries.get(entryId).source,
    })),
  }))
}
