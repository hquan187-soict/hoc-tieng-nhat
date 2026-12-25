import type { IconName } from './art'

export type Area = { path: string; label: string; icon: IconName; tabs: { path: string; label: string }[] }

export const areas: Area[] = [
  { path: '/', label: 'Trang chủ', icon: 'home', tabs: [] },
  { path: '/lo-trinh', label: 'Lộ trình', icon: 'line', tabs: [] },
  { path: '/on-tap', label: 'Ôn tập', icon: 'cards', tabs: [
    { path: '/on-tap', label: 'Thẻ' },
    { path: '/hoc', label: 'Bài tập' },
    { path: '/hoc/ky-nang', label: 'Nghe đọc nói viết' },
  ] },
  { path: '/luyen-jlpt', label: 'Luyện đề', icon: 'paper', tabs: [] },
  { path: '/kham-pha', label: 'Sổ tay', icon: 'book', tabs: [
    { path: '/kham-pha', label: 'Tra cứu' },
    { path: '/ghi-chu', label: 'Ghi chú' },
    { path: '/bo-the', label: 'Bộ thẻ' },
  ] },
  { path: '/thong-ke', label: 'Tôi', icon: 'me', tabs: [
    { path: '/thong-ke', label: 'Thống kê' },
    { path: '/lich-hoc', label: 'Lịch học' },
    { path: '/ca-nhan', label: 'Tài khoản' },
    { path: '/lien-he', label: 'Liên hệ' },
    { path: '/trang-thai', label: 'Trạng thái' },
  ] },
]

/** Pages without a tab that still belong to "Tôi". */
const untabbed = ['/quyen-du-lieu', '/dang-ky', '/admin']

export const pages = areas.flatMap(({ path, label, tabs }) =>
  tabs.length ? tabs.map((tab) => tab.path === path ? { path, label: `${label} · ${tab.label}` } : tab) : [{ path, label }])

function within(path: string, pathname: string) {
  return pathname === path || path !== '/' && pathname.startsWith(path + '/')
}

export function tabOf(area: Area, pathname: string) {
  return area.tabs.filter(({ path }) => within(path, pathname)).sort((a, b) => b.path.length - a.path.length)[0]
}

export function areaOf(pathname: string) {
  return areas.find((area) => within(area.path, pathname) || tabOf(area, pathname)) ??
    (untabbed.includes(pathname) ? areas.at(-1) : undefined)
}
