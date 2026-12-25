import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router'
import { expect, test } from 'vitest'
import type { ContentEntry } from '@htn/content'
import type { Lesson } from './course'
import { entry, lesson } from './course-sample'
import { LessonScreen, Roadmap } from './Roadmap'
import type { Study } from './use-study'
import { emptyWorkspace } from './workspace'
import type { Workspace, WorkspaceState } from './workspace'

const titles: Record<number, string> = { 13: 'Điều mình muốn', 14: 'Nhờ vả', 15: 'Đang làm gì' }
const items = (n: number) => Array.from({ length: 9 }, (_, i) => `${n}-${i}`)
const course: Lesson[] = Array.from({ length: 110 }, (_, i) => i + 1).map((n) =>
  ({ ...lesson(n, n < 26 ? 'N5' : n < 51 ? 'N4' : 'N3', items(n)), title: titles[n] ?? 'Bài mẫu ' + n }))
const entries: ContentEntry[] = items(14).map((id, i) => entry(id, 'N5', i < 7 ? 'vocabulary' : i < 8 ? 'kanji' : 'grammar'))
const learned = new Set([...items(13), ...items(14).slice(0, 5)])
const ready = { status: 'ready', course, lesson: course[13], pack: { schemaVersion: 1, version: 1, entries }, retry() {},
  sources: { ruby: {}, pictures: {}, listening: new Map(), entries: new Map(entries.map((item) => [item.id, item])) },
  progress: { learned, firstAt: new Map() } } as unknown as Study

function show(path: string, change: Partial<Study> = {}, state: Partial<WorkspaceState> = {}) {
  const props = { study: { ...ready, ...change },
    workspace: { state: { ...emptyWorkspace(), ...state }, ready: true, failed: false, apply() {} } as unknown as Workspace }
  return renderToStaticMarkup(<MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/lo-trinh" element={<Roadmap {...props} />} />
    <Route path="/lo-trinh/:n" element={<LessonScreen {...props} />} />
  </Routes></MemoryRouter>)
}
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

test('shows three lines and marks done, current and untouched lessons in words', () => {
  const html = show('/lo-trinh')
  for (const level of ['N5', 'N4', 'N3']) expect(html).toContain(`href="/lo-trinh?tuyen=${level}"`)
  expect(html).toContain('aria-label="Bài 13, Điều mình muốn, đã xong"')
  expect(html).toContain('aria-label="Bài 14, Nhờ vả, đang học, 55%"')
  expect(html).toContain('aria-label="Bài 15, Đang làm gì, chưa học"')
  expect(html).not.toContain('aria-label="Bài 26,')
  expect(show('/lo-trinh?tuyen=N4')).toContain('aria-label="Bài 26,')
})

test('a lesson left half done keeps its share', () => {
  expect(show('/lo-trinh', { lesson: course[2] })).toContain('aria-label="Bài 14, Nhờ vả, đã học 55%"')
})

test('groups N3 by ten', () => {
  const headings = [...show('/lo-trinh?tuyen=N3').matchAll(/<h3[^>]*>(Bài [^<]+)<\/h3>/g)].map(([, name]) => name)
  expect(headings).toEqual(['Bài 51–60', 'Bài 61–70', 'Bài 71–80', 'Bài 81–90', 'Bài 91–100', 'Bài 101–110'])
})

test('lesson 0 is the kana chart and carries no percentage', () => {
  expect(show('/lo-trinh')).toContain('href="/lo-trinh/0"')
  const html = show('/lo-trinh/0')
  expect(html).toContain('あ')
  expect(html).toContain('Katakana')
  expect(html).toContain('aria-label="Nghe か, ka"')
  expect(html).not.toContain('%')
  expect(show('/lo-trinh/0', { status: 'guest', course: undefined })).toContain('あ')
})

test('the lesson page splits into parts, each with its own count', () => {
  const html = show('/lo-trinh/14')
  expect(html).toMatch(/<h1[^>]*>Nhờ vả/)
  expect(text(html)).toContain('Đã học 5/9 mục, 55%')
  expect(text(html)).toMatch(/Từ vựng 5\/7 đã học 2 Kanji 0\/1 đã học 3 Ngữ pháp 0\/1 đã học/)
  expect(html).toContain('href="/kham-pha/14-0"')
  expect(html.match(/class="learned"/g)).toHaveLength(5)
  expect(show('/lo-trinh/14?phan=kanji')).toContain('Kanji của bài')
  expect(show('/lo-trinh/14?phan=ngu-phap')).toContain('Mẫu câu của bài')
  expect(html).not.toContain('Mini test')
})

test('a lesson with a mini test offers it, and shows the stamp once earned', () => {
  const test = [[{ k: 'type' as const, id: '14-0' }]]
  const tested = course.map((item) => item.n === 14 ? { ...item, test } : item)
  expect(show('/lo-trinh/14', { course: tested })).toMatch(/href="\/lo-trinh\/14\/mini-test"[^>]*>Làm mini test/)
  const stamped = { marks: { 'ga-14': { known: true } } }
  expect(show('/lo-trinh/14', { course: tested }, stamped)).toContain('aria-label="Dấu ga bài 14"')
  expect(show('/lo-trinh', {}, stamped)).toContain('có dấu ga')
})

test('lesson page offers study, known and quick check', () => {
  const html = show('/lo-trinh/14')
  expect(html).toMatch(/<button[^>]*class="primary"[^>]*>Học bài này<\/button>/)
  expect(html).toMatch(/<button[^>]*>Tôi đã biết bài này<\/button>/)
  expect(html).toMatch(/href="\/on-tap\?kiem-tra=14"[^>]*>Kiểm tra nhanh/)
  const known = { marks: Object.fromEntries(items(13).map((id) => [id, { known: true }])) }
  expect(show('/lo-trinh/13', {}, known)).toMatch(/<button[^>]*>Bỏ đánh dấu đã biết<\/button>/)
  expect(show('/lo-trinh/13')).not.toContain('đã biết')
})

test('an unknown lesson number links back to the roadmap', () => {
  for (const path of ['/lo-trinh/999', '/lo-trinh/abc']) {
    const html = show(path)
    expect(html).toContain('Không có bài này')
    expect(html).toContain('href="/lo-trinh"')
  }
})

test('without lessons it says why', () => {
  const none = { course: undefined, lesson: undefined }
  expect(show('/lo-trinh', { status: 'guest', ...none })).toContain('Đăng nhập để tải học liệu.')
  expect(show('/lo-trinh', { status: 'ready', ...none })).toContain('Học liệu chưa chia bài')
  expect(show('/lo-trinh/14', { status: 'loading', ...none })).toContain('Đang tải')
})

test('a word written in kana does not repeat its reading', () => {
  const kana = { ...entries[0], text: 'エアコン', readings: ['エアコン'] }
  const html = show('/lo-trinh/14', { sources: { ...ready.sources, entries: new Map([kana, ...entries.slice(1)].map((item) => [item.id, item])) } })
  // Once as the word and once in the name of its speaker button.
  expect(html.match(/エアコン/g)).toHaveLength(2)
  expect(html).toContain('れい')
})

test('a finished lesson leads with the quick check', () => {
  const html = show('/lo-trinh/13')
  expect(html).not.toContain('Học bài này')
  expect(html).toMatch(/<a class="primary"[^>]*href="\/on-tap\?kiem-tra=13"/)
})
