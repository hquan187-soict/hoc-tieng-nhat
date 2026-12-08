import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { expect, test } from 'vitest'
import { App } from './App'

function renderRoute(path: string) {
  return renderToStaticMarkup(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>)
}

test('keeps the desktop navigation and a real empty plan on the home route', () => {
  const html = renderRoute('/')
  expect(html).toContain('<h1>Hôm nay</h1>')
  expect(html).toContain('Mở kết nối để lập kế hoạch.')
  expect(html).toContain('href="/kham-pha"')
})

test('restores deep links and highlights the current section', () => {
  const html = renderRoute('/on-tap')
  expect(html).toContain('<h1>Ôn tập</h1>')
  expect(html).toMatch(/<a[^>]+aria-current="page"[^>]+href="\/on-tap"/)
  expect(renderRoute('/absent')).toContain('Không tìm thấy trang')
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
