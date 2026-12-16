import { listeningBinding } from '../src/fixtureBinding.ts'
import { readFileSync } from 'node:fs'
import { ENTRY_LIMIT, validateImport } from '@htn/content'
import { fixtureCandidate } from './p14-release.ts'

const data = JSON.parse(readFileSync(new URL('../../../packages/content/fixtures/release-1.json', import.meta.url), 'utf8'))
const [seed] = validateImport(data).entries

function tone(hz: number) {
  const samples = 2_000
  const wave = Buffer.alloc(44 + samples * 2)
  wave.write('RIFF'); wave.writeUInt32LE(wave.length - 8, 4); wave.write('WAVEfmt ', 8)
  wave.writeUInt32LE(16, 16); wave.writeUInt16LE(1, 20); wave.writeUInt16LE(1, 22)
  wave.writeUInt32LE(8_000, 24); wave.writeUInt32LE(16_000, 28)
  wave.writeUInt16LE(2, 32); wave.writeUInt16LE(16, 34)
  wave.write('data', 36); wave.writeUInt32LE(samples * 2, 40)
  for (let i = 0; i < samples; i++) wave.writeInt16LE(Math.round(Math.sin(i * 2 * Math.PI * hz / 8_000) * 3000), 44 + 2 * i)
  return new Uint8Array(wave)
}

export function makeFixtureRelease(version: number) {
  const entry = (id: string) => ({ ...seed, id, relatedIds: [],
    source: { ...seed.source, url: `https://fixtures.example.invalid/p14/e08-r${version}` },
    senses: [{ ...seed.senses[0], id: `${id}-sense`, unitId: `${id}-unit` }] })
  const first = entry('p14-synthetic-a')
  const second = entry('p14-synthetic-b')
  const revision = `r${version}`
  const fullPack = [first, ...Array.from({ length: ENTRY_LIMIT - 1 }, (_, i) => entry(`p14-synthetic-${i}`))]
  return fixtureCandidate(version, [fullPack, [second]], [{ id: 'p14-fixture-e08', revision, level: 'N5', items: [
    { id: 'recall', entryId: first.id, skill: 'recall', prompt: 'P14 fixture · Từ vựng', options: ['Đỏ', 'Xanh', 'Vàng'],
      correct: version < 3 ? 0 : 1, explanation: `Rubric fixture bản ${version}.` },
    { id: 'grammar', entryId: second.id, skill: 'grammar', prompt: 'P14 fixture · Ngữ pháp', options: ['A', 'B', 'C'],
      correct: 1, explanation: 'Đối chứng ngữ pháp.' },
    { id: 'reading', entryId: first.id, skill: 'reading', prompt: 'P14 fixture · Đọc', options: ['A', 'B', 'C'],
      correct: 2, explanation: 'Đối chứng bài đọc.', passage: 'Đoạn kiểm thử tổng hợp.' },
    { id: 'listening', entryId: second.id, skill: 'listening', prompt: 'P14 fixture · Nghe', options: ['A', 'B', 'C'],
      correct: 0, explanation: 'Đối chứng phát media.', audio: 'Tín hiệu tổng hợp, không có lời thoại.', trackId: 'test-tone' },
  ] }], { 'test-tone': tone(400 + version * 50) })
}

export function makeWorkerFixtureRelease(version: number) {
  const { manifest, packs, media } = makeFixtureRelease(version)
  return {
    manifest: { fixture: true, schemaVersion: 2, version,
      bindings: [listeningBinding(version, JSON.parse(packs[1].payload).entries[0].senses[0].unitId)],
      packs: manifest.packs.map((ref, i) => ({ ...ref, id: `pack-${i + 1}` })),
      sets: manifest.sets.map(({ draft }) => draft),
      tracks: manifest.tracks.map((track) => ({ ...track, bytes: media[track.id].byteLength })),
    },
    blobs: [...packs.map(({ sha256, payload }) => ({ action: 'stage-pack', body: payload, sha256 })),
      ...manifest.tracks.map(({ id, sha256 }) => ({ action: 'stage-audio', sha256, body: Buffer.from(media[id]).toString('base64') }))],
  }
}
