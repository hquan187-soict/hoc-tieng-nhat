import { BlobReader, ERR_UNSAFE_FILENAME, ZipReader } from '@zip.js/zip.js'
import type { FileEntry } from '@zip.js/zip.js'
import initSqlJs from 'sql.js'
import type { Database } from 'sql.js'
import wasmURL from 'sql.js/dist/sql-wasm.wasm?url'
import { pngSize, zipFiles } from './archive'
import { maxDeckNotes, recallText } from './personal-deck'
import type { Deck, DeckImage, FieldPart, PackageContent } from './personal-deck'
import { createAnkiCollection } from './anki-collection'

const required = ['meta', 'collection.anki21', 'collection.anki2', 'media']
const decoder = new TextDecoder('utf-8', { fatal: true })
const MiB = 1024 * 1024
export const apkgArchiveLimit = 16 * MiB
const apkgExpandedLimit = 24 * MiB
const apkgMemberLimit = 8 * MiB
const apkgImageLimit = 512 * 1024
const memberName = /^(?:0|[1-9][0-9]{0,2})$/
const pngName = /^[a-z0-9][a-z0-9._-]{0,119}\.png$/
const kinds = ['Basic', 'Basic (and reversed card)']
const template = (front: string, back: string) => ({
  qfmt: '{{' + front + '}}', afmt: '{{FrontSide}}\n\n<hr id=answer>\n\n{{' + back + '}}',
})
const sql = () => initSqlJs({ locateFile: () => wasmURL })

async function readMembers(file: Blob) {
  if (file.size > apkgArchiveLimit) throw new Error('APKG vượt giới hạn 16 MiB.')
  const reader = new ZipReader(new BlobReader(file), { useWebWorkers: false })
  try {
    const entries = new Map<string, FileEntry>()
    let total = 0
    for await (const entry of reader.getEntriesGenerator()) {
      const { filename, uncompressedSize: size } = entry
      const unixType = (entry.externalFileAttributes >>> 16) & 0xf000
      if (entry.directory || (unixType !== 0 && unixType !== 0x8000) || entry.encrypted ||
          ![0, 8].includes(entry.compressionMethod) || entries.has(filename) ||
          (!required.includes(filename) && !memberName.test(filename))) throw new Error('APKG có mục ZIP không hợp lệ.')
      total += size
      if (entries.size >= 128 || total > apkgExpandedLimit ||
          size > (memberName.test(filename) ? apkgImageLimit : apkgMemberLimit)) throw new Error('APKG vượt giới hạn giải nén.')
      entries.set(filename, entry)
    }
    if (required.some((name) => !entries.has(name))) throw new Error('Chỉ hỗ trợ APKG Legacy 2.')
    const payloads = new Map<string, Uint8Array<ArrayBuffer>>()
    for (const [name, entry] of entries) {
      const bytes = new Uint8Array(entry.uncompressedSize)
      let offset = 0
      await entry.getData(new WritableStream<Uint8Array>({
        write(chunk) {
          if (offset + chunk.length > bytes.length) throw new Error('Kích thước ZIP không khớp.')
          bytes.set(chunk, offset)
          offset += chunk.length
        },
      }), { checkSignature: true, checkOverlappingEntry: true })
      if (offset !== bytes.length) throw new Error('Kích thước ZIP không khớp.')
      payloads.set(name, bytes)
    }
    const marker = payloads.get('meta')!
    if (marker.length !== 2 || marker[0] !== 8 || marker[1] !== 2) throw new Error('Chỉ hỗ trợ APKG Legacy 2.')
    return payloads
  } catch (error) {
    if (error instanceof Error && error.message === ERR_UNSAFE_FILENAME) throw new Error('APKG có mục ZIP không hợp lệ.')
    throw error
  } finally { await reader.close() }
}

async function readMedia(payloads: Awaited<ReturnType<typeof readMembers>>, mayExport: boolean) {
  const media = new Map<string, DeckImage>()
  const index = decoder.decode(payloads.get('media'))
  // The legacy media manifest is a flat numeric-key to PNG-name map.
  const pair = /"((?:0|[1-9][0-9]{0,2}))"\s*:\s*"([a-z0-9][a-z0-9._-]{0,119}\.png)"/g
  if (!/^\{\s*(?:x(?:\s*,\s*x)*)?\s*\}$/.test(index.trim().replace(pair, 'x'))) throw new Error('Danh mục ảnh sai định dạng.')
  const seen = new Set<string>()
  for (const [, key, name] of index.matchAll(pair)) {
    const data = payloads.get(key)
    if (!data || seen.has(key) || media.has(name)) throw new Error('Danh mục ảnh bị trùng hoặc thiếu.')
    pngSize(data)
    const blob = new Blob([data], { type: 'image/png' })
    const image = await createImageBitmap(blob)
    image.close()
    const hash = await crypto.subtle.digest('SHA-256', data)
    const digest = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('')
    media.set(name, { id: digest + '/' + name, name, blob, mayExport })
    seen.add(key)
  }
  if (seen.size !== payloads.size - required.length) throw new Error('Danh mục ảnh không khớp với gói.')
  return media
}

const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' }
function decodeEntities(value: string) {
  return value.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (original: string, entity: string) => {
    if (!entity.startsWith('#')) return entities[entity] ?? original
    const hex = entity[1].toLowerCase() === 'x'
    const point = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10)
    return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : '\ufffd'
  })
}

function readField(html: string, media: Map<string, DeckImage>): FieldPart[] {
  if (!html.length || html.length > 16_000) throw new Error('Trường thẻ trống hoặc quá dài.')
  const result: FieldPart[] = []
  let bold = 0
  for (const token of html.match(/<[^>]*>|[^<]+|</g) ?? []) {
    if (token === '<b>') { bold++; result.push({ type: 'bold' }) }
    else if (token === '</b>' && bold > 0) { bold--; result.push({ type: 'end-bold' }) }
    else if (/^<br\s*\/?>$/.test(token)) result.push({ type: 'break' })
    else if (token.startsWith('<')) {
      const image = media.get(/^<img src="([a-z0-9._-]+)"\s*\/?>$/.exec(token)?.[1] ?? '')
      if (!image) throw new Error('HTML hoặc ảnh không được hỗ trợ.')
      result.push({ type: 'image', value: image.id })
    } else result.push({ type: 'text', value: decodeEntities(token) })
  }
  if (bold || (!recallText(result) && !result.some((part) => part.type === 'image'))) throw new Error('Trường thẻ không hợp lệ.')
  return result
}

function readCollection(db: Database, media: Map<string, DeckImage>): PackageContent {
  db.run('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON')
  const tables = db.exec('PRAGMA main.table_list')[0]?.values
  if (['col', 'cards', 'notes'].some((name) => !tables?.some((row) => row[0] === 'main' && row[1] === name && row[2] === 'table'))) {
    throw new Error('Schema Anki không được hỗ trợ.')
  }
  const col = db.exec('SELECT ver,models FROM col LIMIT 2')[0]?.values
  if (col?.length !== 1 || col[0][0] !== 11 || typeof col[0][1] !== 'string') throw new Error('Phiên bản bộ sưu tập Anki không được hỗ trợ.')
  const models = JSON.parse(col[0][1]) as Record<string, {
    name: string; type: number; flds: { name: string; ord: number }[]; tmpls: { ord: number; qfmt: string; afmt: string }[]
  }>
  const directions = new Map<number, number[]>()
  const cardRows = db.exec('SELECT nid,ord FROM cards LIMIT 2001')[0]?.values ?? []
  if (cardRows.length > 2 * maxDeckNotes) throw new Error('Bộ thẻ vượt giới hạn 2.000 thẻ.')
  for (const [id, ord] of cardRows) {
    if (!Number.isSafeInteger(id) || (ord !== 0 && ord !== 1)) throw new Error('Hướng thẻ không hợp lệ.')
    const list = directions.get(Number(id)) ?? []
    list.push(ord)
    directions.set(Number(id), list)
  }
  const rows = db.exec('SELECT id,guid,mid,flds FROM notes ORDER BY id LIMIT 1001')[0]?.values ?? []
  if (!rows.length || rows.length > maxDeckNotes) throw new Error('APKG phải có từ 1 đến 1.000 ghi mục.')
  const guids = new Set<string>()
  const notes = rows.map(([id, guid, modelId, fields]) => {
    const model = models[String(modelId)]
    if (!model || model.type !== 0 || !kinds.includes(model.name) ||
        !Array.isArray(model.flds) || model.flds.length !== 2 ||
        model.flds.some((field, ord) => field.name !== ['Front', 'Back'][ord] || field.ord !== ord)) {
      throw new Error('Chỉ hỗ trợ đúng mẫu Basic và Basic reversed.')
    }
    const reversed = model.name === kinds[1]
    const layout = reversed ? [template('Front', 'Back'), template('Back', 'Front')] : [template('Front', 'Back')]
    const ordinals = directions.get(Number(id))?.sort()
    if (!Array.isArray(model.tmpls) || model.tmpls.length !== layout.length ||
        model.tmpls.some((item, ord) => item.ord !== ord || item.qfmt !== layout[ord].qfmt || item.afmt !== layout[ord].afmt) ||
        ordinals?.length !== layout.length || ordinals.some((ord, index) => ord !== index)) throw new Error('Mẫu hoặc hướng thẻ không được hỗ trợ.')
    const values = typeof fields === 'string' ? fields.split('\x1f') : []
    if (!Number.isSafeInteger(id) || typeof guid !== 'string' || !/^[!-~]{1,64}$/.test(guid) || guids.has(guid) || values.length !== 2) {
      throw new Error('Định danh hoặc trường thẻ không hợp lệ.')
    }
    directions.delete(Number(id))
    guids.add(guid)
    return { guid, reversed, front: readField(values[0], media), back: readField(values[1], media) }
  })
  if (directions.size) throw new Error('Có thẻ thiếu ghi mục.')
  const references = new Set(notes.flatMap(({ front, back }) => [...front, ...back].flatMap((part) => part.type === 'image' ? [part.value] : [])))
  return { notes, media: [...media.values()].filter(({ id }) => references.has(id)) }
}

export async function readApkg(file: Blob, mayExport: boolean) {
  const payloads = await readMembers(file)
  const media = await readMedia(payloads, mayExport)
  const { Database } = await sql()
  const db = new Database(payloads.get('collection.anki21'))
  try { return readCollection(db, media) }
  finally { db.close() }
}

export async function writeApkg(deck: Deck) {
  const { Database } = await sql()
  const db = new Database()
  try {
    const referenced = new Set(deck.notes.flatMap(({ front, back }) => [...front, ...back].flatMap((part) => part.type === 'image' ? [part.value] : [])))
    const media = deck.media.filter(({ id }) => referenced.has(id))
    if (media.length !== referenced.size || media.some((image) => !image.mayExport || !pngName.test(image.name))) {
      throw new Error('Có ảnh chưa được phép xuất. APKG chưa được tạo.')
    }
    const names = new Set<string>()
    const mapped = new Map<string, string>()
    const entries: [string, Blob][] = []
    const manifest: Record<string, string> = {}
    for (const image of media) {
      const name = names.has(image.name) ? image.id.split('/')[0] + '-' + image.name.slice(0, 48) + '.png' : image.name
      if (names.has(name)) throw new Error('Trùng tên ảnh khi xuất.')
      names.add(name)
      mapped.set(image.id, name)
      manifest[String(entries.length)] = name
      entries.push([String(entries.length), image.blob])
    }
    await createAnkiCollection(db, deck, mapped)
    const data = new Blob([new Uint8Array(db.export())])
    if (data.size > apkgMemberLimit || 2 * data.size + media.reduce((sum, image) => sum + image.blob.size, 0) + 16_384 > apkgExpandedLimit) {
      throw new Error('Bộ này vượt giới hạn giải nén APKG.')
    }
    entries.push(['collection.anki21', data], ['collection.anki2', data], ['meta', new Blob([Uint8Array.of(8, 2)])],
      ['media', new Blob([JSON.stringify(manifest)])])
    const output = await zipFiles(entries)
    if (output.size > apkgArchiveLimit) throw new Error('Bộ này vượt giới hạn 16 MiB của APKG.')
    return output
  } finally { db.close() }
}
