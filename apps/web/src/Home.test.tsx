import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { expect, test } from 'vitest'
import type { Lesson } from './course'
import { lesson } from './course-sample'
import type { Days } from './days'
import { Home } from './Home'
import type { Study } from './use-study'
import { emptyWorkspace, newStudyDraft } from './workspace'
import type { Workspace, WorkspaceState } from './workspace'

const titled = (n: number, title: string, level: Lesson['level'] = 'N5') => ({ ...lesson(n, level, [n + '-a', n + '-b']), title })
const course = [titled(13, 'Điều mình muốn'), titled(14, 'Nhờ vả'), titled(15, 'Đang làm gì'), titled(26, 'Giải thích', 'N4')]
const days: Days = {
  yesterday: { lesson: course[0], fresh: ['泳ぐ', '遊ぶ'], reviewed: 21, forgotten: 3, lastStudied: '2026-12-24' },
  today: { review: { done: 18, total: 18 }, again: 0, words: { done: 0, total: 5 }, kanji: { done: 0, total: 2 }, grammar: { done: 0, total: 1 } },
  tomorrow: { due: 12, fresh: 8, lesson: course[1] },
}
const ready: Study = { status: 'ready', course, lesson: course[1], days, retry() {}, sources: { ruby: {}, pictures: {}, entries: new Map(), listening: new Map() },
  progress: { learned: new Set(['13-a', '13-b', '14-a']), firstAt: new Map([['13-a', 1]]) } }

function show(change: Partial<Study> = {}, state: Partial<WorkspaceState> = {}) {
  const workspace = { state: { ...emptyWorkspace(), ...state }, ready: true, failed: false, apply() {} } as unknown as Workspace
  return renderToStaticMarkup(<MemoryRouter><Home study={{ ...ready, ...change }} workspace={workspace} /></MemoryRouter>)
}
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
const primaries = (html: string) => html.match(/class="primary"/g)?.length ?? 0

test('names the lesson, neighbours and both actions', () => {
  const html = show()
  expect(text(html)).toContain('Bạn đang ở N5, bài 14')
  expect(html).toContain('<h1>Nhờ vả</h1>')
  expect(text(html)).toMatch(/Bài 13 .*Bài 15/)
  expect(html).toMatch(/<a[^>]*href="\/on-tap\?bai=14"[^>]*>Học tiếp bài 14<\/a>/)
  expect(html).toMatch(/<a[^>]*href="\/lo-trinh"[^>]*>Đổi bài khác<\/a>/)
})

test('first and last lesson have one neighbour', () => {
  expect(text(show({ lesson: course[0] }))).toMatch(/Ga đầu tuyến .*Bài 14/)
  expect(text(show({ lesson: course[3] }))).toMatch(/Bài 15 .*Ga cuối tuyến/)
})

test('shows the held place only when there is one', () => {
  expect(show()).not.toContain('Đang giữ chỗ')
  const html = show({ lesson: course[3], held: course[1] })
  expect(text(html)).toContain('Đang giữ chỗ ở N5 bài 14')
  expect(html).toMatch(/<button[^>]*>Quay lại bài 14<\/button>/)
})

test('three tickets show counts and links', () => {
  const html = show()
  expect(text(html)).toMatch(/Hôm qua .*Điều mình muốn .*泳ぐ .*21 thẻ.*quên 3/)
  expect(html).toMatch(/href="\/on-tap\?the=15"[^>]*>.*?Ôn thẻ đến hạn.*?18\/18/)
  expect(html).toMatch(/href="\/on-tap\?bai=14&amp;loai=tu"[^>]*>.*?Từ mới.*?0\/5/)
  expect(html).toMatch(/href="\/on-tap\?bai=14&amp;loai=kanji"[^>]*>.*?Kanji mới.*?0\/2/)
  expect(html).toMatch(/href="\/on-tap\?bai=14&amp;loai=ngu-phap"[^>]*>.*?Ngữ pháp.*?0\/1/)
  expect(text(html)).toMatch(/Ngày mai .*dự kiến/i)
  expect(text(html)).toMatch(/Xong .*Ôn thẻ đến hạn .*Chưa xong .*Từ mới/)
})

test('cards due again appear on their own line', () => {
  expect(text(show())).not.toContain('vừa học cần xem lại')
  expect(text(show({ days: { ...days, today: { ...days.today, again: 8 } } }))).toContain('8 thẻ vừa học cần xem lại')
})

test('a plan without new items says which mode does it', () => {
  const none = { done: 0, total: 0 }
  const html = show({ days: { ...days, today: { ...days.today, words: none, kanji: none, grammar: none } } },
    { plan: { mode: 'vacation', reviewCap: 5, newCap: 0 } })
  expect(text(html)).toContain('Chế độ Kỳ nghỉ không thêm mục mới')
})

test('rest day and brand-new account read differently', () => {
  const rest = { fresh: [], reviewed: 0, forgotten: 0 }
  const paused = text(show({ days: { ...days, yesterday: { ...rest, lastStudied: '2026-12-22' } } }))
  expect(paused).toContain('Hôm qua nghỉ')
  expect(paused).toContain('22/12')
  const fresh = text(show({ days: { ...days, yesterday: rest } }))
  expect(fresh).toContain('Chưa có lượt học nào')
  expect(fresh).not.toContain('Hôm qua nghỉ')
})

test('each line shows its share of learned items', () => {
  const html = show()
  expect(html).toMatch(/href="\/lo-trinh\?tuyen=N5"[^>]*>.*?50%/)
  expect(html).toMatch(/href="\/lo-trinh\?tuyen=N4"[^>]*>.*?0%/)
})

test('an unfinished exercise is one line on the page', () => {
  const draft = { ...newStudyDraft([{ revisionId: 'q', version: 1 } as never], false, 'Luyện tập'), id: 'x' }
  expect(show({}, { drafts: { x: draft } })).toMatch(/href="\/hoc\?nhap=x"/)
  expect(show()).not.toContain('/hoc?nhap')
})

test('guest, loading, offline, failed, empty, undivided and finished states', () => {
  const none = { course: undefined, lesson: undefined, days: undefined }
  const guest = show({ status: 'guest', ...none })
  expect(guest).toContain('<h1>Đăng nhập để xem bài đang học</h1>')
  expect(guest).toMatch(/href="\/ca-nhan"[^>]*>Đăng nhập</)
  expect(guest).toMatch(/href="\/luyen-jlpt"[^>]*>Luyện đề</)
  expect(show({ status: 'loading', ...none })).toContain('Đang tải')
  expect(show({ status: 'offline', ...none })).toContain('Chưa tải được bài. Kết nối lại để học.')
  expect(show({ status: 'failed', ...none })).toMatch(/<button[^>]*>Tải lại<\/button>/)
  expect(show({ status: 'empty', ...none })).toContain('Chưa phát hành học liệu')
  const undivided = show(none)
  expect(undivided).toContain('Học liệu chưa chia bài')
  expect(undivided).toContain('href="/on-tap"')
  const finished = show({ lesson: undefined })
  expect(finished).toContain('Bạn đã đi hết ba tuyến')
  for (const html of [guest, undivided, finished]) expect(primaries(html)).toBe(1)
})

test('has exactly one primary action', () => {
  expect(primaries(show())).toBe(1)
  expect(primaries(show({ lesson: course[3], held: course[1] }))).toBe(1)
})

test('an answered question counts as done in the unfinished strip', () => {
  const draft = { ...newStudyDraft([{ revisionId: 'q', version: 1 } as never, { revisionId: 'r', version: 1 } as never], false, 'Luyện tập'), id: 'x' }
  const saved = { ...draft.answer, saved: { answer: 'a', outcome: 'correct_independent' as const } }
  const strip = (change: object) => show({}, { drafts: { x: { ...draft, ...change } } })
  expect(strip({ answer: saved })).toContain('câu 2 / 2')
  expect(strip({ answer: saved, results: [saved.saved] })).not.toContain('Đang làm dở')
})
