import { findContent, searchKey, verifyPack } from '@htn/content'
import type { ContentEntry } from '@htn/content'
import { accountRequest } from './auth'

export async function loadPack(version?: number) {
  const data = await accountRequest(version === undefined ? 'content' : `content/${version}`)
  return data === null ? undefined : (await verifyPack(data)).pack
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
