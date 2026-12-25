import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { expect, test } from 'vitest'
import { App } from './App'

function renderRoute(path: string) {
  return renderToStaticMarkup(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>)
}

const paths = ['/', '/hoc', '/hoc/ky-nang', '/on-tap', '/kham-pha', '/luyen-jlpt', '/ghi-chu', '/thong-ke',
  '/ca-nhan', '/lo-trinh', '/bo-the', '/lich-hoc', '/lien-he', '/trang-thai', '/quyen-du-lieu', '/dang-ky', '/admin']

function nav(html: string, label: string) {
  return html.match(new RegExp(`<nav[^>]*aria-label="${label}"[^>]*>(.*?)</nav>`))?.[1] ?? ''
}

test('the main menu has six areas in study order', () => {
  const menu = nav(renderRoute('/'), 'Điều hướng chính')
  expect([...menu.matchAll(/<a[^>]*>(.*?)<\/a>/g)].map(([, inner]) => inner.replace(/<[^>]+>/g, '')))
    .toEqual(['Trang chủ', 'Lộ trình', 'Ôn tập', 'Luyện đề', 'Sổ tay', 'Tôi'])
})

test('a page inside an area marks both the area and its tab', () => {
  const html = renderRoute('/ghi-chu')
  expect(nav(html, 'Điều hướng chính')).toMatch(/<a(?=[^>]*aria-current="true")[^>]*href="\/kham-pha"/)
  expect(nav(html, 'Trong mục')).toMatch(/<a(?=[^>]*aria-current="page")[^>]*href="\/ghi-chu"/)
  expect(nav(renderRoute('/quyen-du-lieu'), 'Điều hướng chính')).toMatch(/aria-current="true"[^>]*href="\/thong-ke"/)
  expect(nav(renderRoute('/hoc/ky-nang'), 'Trong mục').match(/aria-current/g)).toHaveLength(1)
  expect(nav(renderRoute('/hoc/ky-nang'), 'Chọn kỹ năng').match(/aria-current/g)).toHaveLength(1)
  expect(nav(renderRoute('/on-tap'), 'Điều hướng chính')).toMatch(/aria-current="page"[^>]*href="\/on-tap"/)
})

test.each(paths)('%s still opens', (path) => {
  expect(renderRoute(path)).not.toContain('Không tìm thấy trang')
})

test('an unknown address leads home', () => {
  expect(renderRoute('/absent')).toContain('Không tìm thấy trang')
  expect(renderRoute('/absent')).toContain('Về trang chủ')
})

test('renders a Japanese ruby component and a labelled owner-only account form', () => {
  const demo = renderRoute('/components')
  expect(demo).toContain('lang="ja"')
  expect(demo).toContain('<rt>きょう</rt>')
  const account = renderRoute('/ca-nhan')
  expect(account).toContain('autoComplete="username"')
  expect(account).toContain('autoComplete="current-password"')
  expect(account).not.toContain('Đăng ký')
  expect(renderRoute('/admin')).toContain('Trang này cần quyền quản trị')
})
