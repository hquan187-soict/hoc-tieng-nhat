import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { findContent, validateImport, verifyPack } from './index.ts'

const fixture: unknown[] = JSON.parse(readFileSync(new URL('../fixtures/release-1.json', import.meta.url), 'utf8'))
const audit: { id: string; decision: string }[] = JSON.parse(readFileSync(new URL('../fixtures/n5-source-audit.json', import.meta.url), 'utf8'))
const { entries } = validateImport(fixture)

function envelope(values: unknown[], generation = 1, version = 3) {
  const payload = JSON.stringify({ schemaVersion: 1, version, entries: values })
  return {
    schemaVersion: 1, generation, version, payload, bytes: Buffer.byteLength(payload),
    sha256: createHash('sha256').update(payload).digest('hex'),
  }
}

test('preserves all audited dispositions outside the publishable fixture', () => {
  expect(audit.map(({ id }) => id)).toEqual(Array.from({ length: 12 }, (_, i) => 'N5-' + String(i + 1).padStart(2, '0')))
  expect(audit.filter(({ decision }) => decision === 'candidate')).toHaveLength(4)
  expect(audit.filter(({ decision }) => decision === 'pending')).toHaveLength(2)
  expect(audit.filter(({ decision }) => decision === 'excluded')).toHaveLength(6)
  expect(validateImport(fixture)).toMatchObject({ privateSkipped: 1, issues: [], entries })
  expect(validateImport([{ ...entries[0], source: { ...entries[0].source, license: '' } }]).issues[0].code)
    .toBe('PROVENANCE_OR_LICENSE_REQUIRED')
})

test('searches by kana, romaji, kanji and Vietnamese with or without accents', () => {
  for (const q of ['かくうねこ', 'カクウネコ', 'Kakuu neko', '架空猫', 'mèo tưởng tượng', 'meo tuong tuong']) {
    expect(findContent(entries, q).map(({ id }) => id)).toEqual(['p04-fixture-vocab'])
  }
  expect(findContent(entries, 'chị riêng tư')).toEqual([])
})

test('verifies the complete release before displaying it', async () => {
  const pack = envelope(entries)
  expect(await verifyPack(pack)).toMatchObject({ generation: 1, pack: { version: 3, entries } })
  expect((await verifyPack(envelope(entries, 3, 3))).generation).toBe(3)
  await expect(verifyPack({ ...pack, sha256: '0'.repeat(64) })).rejects.toThrow('INVALID_PACK_HASH')
  await expect(verifyPack({ ...pack, bytes: pack.bytes - 1 })).rejects.toThrow('INVALID_PACK_SIZE')
  await expect(verifyPack(envelope(fixture))).rejects.toThrow('INVALID_PACK_ENTRIES')
})
