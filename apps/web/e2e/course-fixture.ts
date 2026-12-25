import type { Page } from '@playwright/test'
import { validateImport } from '@htn/content'
import type { ContentEntry } from '@htn/content'
import { fixturePack } from '../local-preview/p14-release'
import { ownerId, sessionFixture } from './local-fixture'

const lessons = [
  [13, 'N5', 'Điều mình muốn', 'たい'], [14, 'N5', 'Nhờ vả', 'てください'], [15, 'N5', 'Đang làm gì', 'ています'],
  [26, 'N4', 'Giải thích lý do', 'んです'], [51, 'N3', 'Vừa làm vừa', 'つつ'],
] as const

function entry(n: number, i: number, level: ContentEntry['level'], kind: ContentEntry['kind']): ContentEntry {
  const id = `course-${n}-${i}`
  return { id, kind, level, text: `例${n}-${i}`, readings: ['れい'], romaji: ['rei'], relatedIds: [], visibility: 'public',
    formation: kind === 'grammar' ? `例${n}です。` : '',
    source: { license: 'FIXTURE', url: 'https://fixtures.example.invalid/course', attribution: 'Dữ liệu giả' },
    senses: [{ id: id + '-sense', unitId: id + '-unit', meaningKey: id, meaning: `nghĩa ${n} số ${i}` }],
    questions: kind !== 'vocabulary' || i > 2 ? [] : [{ id: id + '-q', unitId: id + '-unit', kind: 'jp-vn',
      prompt: `Nghĩa của 例${n}-${i}?`, answers: [`nghĩa ${n} số ${i}`], hints: ['Gợi ý một', 'Gợi ý hai'], explanation: 'Câu giả.' }],
  }
}

/**
 * Five short lessons of made-up content, served without a database. Reviews stay in the browser,
 * unless `live` leaves login and sync to the local Worker.
 */
export async function connectCourse(page: Page, { course = true, live = false }: { course?: boolean; live?: boolean } = {}) {
  const entries = lessons.flatMap(([n, level]) => Array.from({ length: 23 }, (_, i) =>
    entry(n, i + 1, level, i < 20 ? 'vocabulary' : i < 22 ? 'kanji' : 'grammar')))
  const { issues } = validateImport(entries)
  if (issues.length) throw new Error('Course fixture: ' + JSON.stringify(issues[0]))
  const pack = fixturePack(1, entries)
  const sets = [['N5', 1], ['N5', 2], ['N4', 1]].map(([level, n]) => ({ id: `${level}-mock-0${n}`.toLowerCase(), level, revision: 'r1',
    items: ['recall', 'grammar'].map((skill, i) => ({ id: 'q' + i, skill, prompt: `Câu giả ${i + 1}`, options: ['例', '本', '人'], correct: 0, explanation: 'Câu giả.' })) }))
  const manifestPayload = JSON.stringify({ fixture: false, schemaVersion: 2, version: 1, sets, tracks: [],
    packs: [{ id: 'pack-1', bytes: pack.bytes, sha256: pack.sha256 }],
    lessons: ['reading', 'listening'].map((kind) => ({ id: 'n5-' + kind + '-1', kind, level: 'N5', content: 'これは例です。',
      question: '何ですか。', choices: ['例', '本'], answer: '例', explanation: 'Câu giả.' })),
    ...course && { course: { version: 1, lessons: lessons.map(([n, level, title, ja]) => ({ n, level, title, ja,
      items: Array.from({ length: 23 }, (_, i) => `course-${n}-${i + 1}`) })) } },
  })
  const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization,content-type',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' }
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(manifestPayload))
  const release = { manifestPayload, sha256: Buffer.from(digest).toString('hex'), generation: 1, invalidated: [] }
  await page.route('http://127.0.0.1:8787/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1/', '')
    if (live && !path.startsWith('content')) return route.continue()
    const reply = (json: unknown, status = 200) => route.fulfill({ json, status, headers })
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    if (path === 'auth/login') return reply({ ownerId, accessToken: sessionFixture, access: 'owner' })
    if (/^content(\/1)?$/.test(path)) return reply(null)
    if (/^content-v2(\/1)?$/.test(path)) return reply(release)
    if (path === 'content-v2/1/pack/pack-1') return reply({ body: pack.payload })
    if (path.startsWith('sync/')) return route.abort()
    return reply({ code: 'FIXTURE_ROUTE_NOT_FOUND' }, 404)
  })
}
