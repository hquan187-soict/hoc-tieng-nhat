import { findContent, searchKey, verifyPack } from '@htn/content'
import type { ContentEntry } from '@htn/content'
import { catalog } from './catalog'
import { accountRequest, type OwnerSession } from './auth'

export const contentLogin = 'Đăng nhập để tải học liệu.'

export async function loadPack(owner: OwnerSession | undefined, version?: number) {
  if (!owner?.accessToken) throw new Error(contentLogin)
  const data = await accountRequest(version === undefined ? 'content' : `content/${version}`, owner)
  if (data === null) {
    const release = await catalog(owner, version)
    const packs = await Promise.all(release.packs.map(async ref => {
      const part = await accountRequest('content-v2/' + release.version + '/pack/' + ref.id, owner) as { body: string }
      return (await verifyPack({ ...ref, schemaVersion: 1, generation: release.generation,
        version: release.version, payload: part.body })).pack
    }))
    return { ...packs[0], release, entries: packs.flatMap(pack => pack.entries) }
  }
  return data === null ? undefined : (await verifyPack(data)).pack
}

/** Review history is keyed by unit, so screens need the word and meaning behind each one. */
export function sensesByUnit(entries: ContentEntry[] = []) {
  return new Map(entries.flatMap((entry) => entry.senses.map((sense) => [sense.unitId, { entry, sense }] as const)))
}

function nearWord(word: string, query: string) {
  if (word.includes(query)) return true
  if (query.length < 3 || Math.abs(word.length - query.length) > 1) return false
  const longer = word.length < query.length ? query : word
  const shorter = word.length < query.length ? word : query
  let first = 0
  while (first < shorter.length && longer[first] === shorter[first]) first++
  return longer.slice(first + 1) === shorter.slice(first + Number(longer.length === shorter.length))
}

export function searchPaletteEntries(entries: ContentEntry[], query: string) {
  const direct = findContent(entries, query)
  const directIds = new Set(direct.map((entry) => entry.id))
  const terms = searchKey(query).split(/\s+/).filter(Boolean)
  return [...direct, ...entries.filter((entry) => {
    if (directIds.has(entry.id)) return false
    const words = searchKey([entry.text, ...entry.readings, ...entry.romaji, entry.formation,
      ...entry.senses.map((sense) => sense.meaning)].join(' ')).split(/\s+/)
    return terms.every((term) => words.some((word) => nearWord(word, term)))
  })]
}
