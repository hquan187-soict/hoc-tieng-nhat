import { Confetti, useDaily } from './Daily'
import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router'
import { searchKey } from '@htn/content'
import type { ContentEntry } from '@htn/content'
import { AccountScreen, AdminScreen, useTheme } from './Account'
import { Curriculum } from './Curriculum'
import { ComponentDemo } from './Japanese'
import { ExerciseScreen } from './ExerciseScreen'
import { Explorer } from './Knowledge'
import { NotebookScreen } from './NotebookScreen'
import { EvaluationScreen } from './EvaluationScreen'
import { DataRights } from './DataRights'
import { DeckScreen } from './DeckScreen'
import { addPackage, newDeck, plainField } from './personal-deck'
import { MemoryScreen } from './MemoryScreen'
import { Today } from './Today'
import { StudyCalendar } from './StudyCalendar'
import { Contact, Registration, ServiceStatus } from './Community'
import { JLPTScreen } from './JLPTScreen'
import { Skills } from './Skills'
import { contentLogin, loadPack, searchPaletteEntries } from './content'
import { useAccount } from './use-account'
import { useWorkspace } from './workspace'

const sections = [
  { path: '/', label: 'Hôm nay' },
  { path: '/hoc', label: 'Học' },
  { path: '/on-tap', label: 'Ôn tập' },
  { path: '/kham-pha', label: 'Khám phá' },
  { path: '/luyen-jlpt', label: 'Luyện JLPT' },
  { path: '/ghi-chu', label: 'Ghi chú' },
  { path: '/thong-ke', label: 'Thống kê' },
  { path: '/ca-nhan', label: 'Cá nhân' },
  { path: '/lo-trinh', label: 'Lộ trình' },
  { path: '/bo-the', label: 'Bộ thẻ' },
  { path: '/lich-hoc', label: 'Lịch học' },
  { path: '/lien-he', label: 'Liên hệ' },
  { path: '/trang-thai', label: 'Trạng thái' },
]
const icons = [
  'M3 11 12 3l9 8v10h-6v-7H9v7H3Z', 'M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1v14',
  'M3 10a9 9 0 1 1 2 8M3 4v6h6M12 7v6l3 2', 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M16 8l-3 5-5 3 3-5Z',
  'M6 3h12v18H6ZM9 8h6M9 13l2 2 4-4','M4 20l1-5L17 3l4 4L9 19ZM14 6l4 4',
  'M4 20v-7M12 20V4M20 20V9','M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 7 0 0 1 16 0',
  'M3 6h14a3 3 0 0 1 0 6H7a3 3 0 0 0 0 6h14','M7 3h14v14H7ZM3 7v14h14',
  'M3 6h18v15H3ZM3 11h18M8 3v5M16 3v5','M3 5h18v14H3ZM3 5l9 8 9-8','M2 12h6l3-8 4 16 2-8h5',
]

function useOnline() {
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine)
  useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])
  return online
}

function SearchPalette({ online, trigger, onClose, owner }: { owner: ReturnType<typeof useAccount>['owner']; online: boolean; trigger: () => HTMLElement | null; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [entries, setEntries] = useState<ContentEntry[]>([])
  const [query, setQuery] = useState('')
  const [failed, setFailed] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const composing = useRef(false)
  const ended = useRef(-Infinity)
  const navigate = useNavigate()
  const pages = sections.filter((section) => searchKey(section.label).includes(searchKey(query)))
  const matches = online && query.trim() ? searchPaletteEntries(entries, query).slice(0, 12) : []
  useEffect(() => {
    const node = dialog.current
    if (node && !node.open) node.showModal()
    input.current?.focus()
    return () => {
      if (node?.open) node.close()
      trigger()?.focus()
    }
  }, [])
  useEffect(() => {
    if (!online || !owner) return
    let current = true
    loadPack(owner).then((pack) => { if (current) setEntries(pack?.entries ?? []) },
      () => { if (current) setFailed(true) })
    return () => { current = false }
  }, [online, owner])
  return <dialog ref={dialog} aria-labelledby="palette-title" className="palette"
    onCancel={(event) => { event.preventDefault(); onClose() }}>
    <header className="panel-heading"><h2 id="palette-title">Tìm trang hoặc kiến thức</h2>
      <button type="button" onClick={onClose}>Đóng</button></header>
    <form className="fields" onSubmit={(event) => {
      event.preventDefault()
      if (composing.current || performance.now() - ended.current < 50) return
      const first = pages[0]?.path ?? (matches[0] && '/kham-pha/' + matches[0].id)
      if (first) { onClose(); navigate(first) }
    }}>
      <label className="field">Từ khóa
        <input ref={input} type="search" value={query} maxLength={120} onChange={(event) => setQuery(event.target.value)}
          onCompositionStart={() => { composing.current = true }}
          onCompositionEnd={() => { composing.current = false; ended.current = performance.now() }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (composing.current || event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault()
          }} />
      </label>
    </form>
    <div role="status">{!online ? <p>Mất kết nối. Bạn vẫn có thể tìm trang. Kết nối lại để tìm học liệu.</p>
      : !owner ? <p>{contentLogin}</p> : failed ? <p>Chưa tải được kết quả học liệu.</p> : null}</div>
    <ul>
      {pages.map((page) => <li key={page.path}><Link to={page.path} onClick={onClose}>{page.label}</Link></li>)}
      {matches.map((entry) => <li key={entry.id}><Link to={'/kham-pha/' + entry.id} onClick={onClose}>
        <bdi lang="ja">{entry.text}</bdi> · {entry.senses[0].meaning}</Link></li>)}
    </ul>
    {online && !pages.length && !matches.length && <p>Không có kết quả.</p>}
  </dialog>
}

export function App() {
  const account = useAccount()
  const theme = useTheme()
  if (account.restoring) return <main role="status">Đang khôi phục phiên…</main>
  if (account.owner?.access === 'needs_mfa') {
    return <main id="main">
      <AdminScreen account={account} />
    </main>
  }
  return <WorkspaceShell key={account.owner?.ownerId ?? 'guest'} account={account} theme={theme} />
}

function WorkspaceShell({ account, theme }: { account: ReturnType<typeof useAccount>; theme: ReturnType<typeof useTheme> }) {
  const workspace = useWorkspace(account.owner?.ownerId.toLowerCase() ?? 'guest')
  const online = useOnline()
  const location = useLocation()
  const daily = useDaily(account, location.key)
  const [focus, setFocus] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [palette, setPalette] = useState(false)
  const paletteButton = useRef<HTMLButtonElement>(null)
  const studying = location.pathname === '/hoc'
  const focused = studying && focus
  const draft = workspace.state.drafts[new URLSearchParams(location.search).get('nhap') ?? '']
  // The exercise panel owns in-question lookups so assisted evidence is written with the same draft.
  const inQuestion = studying && Boolean(draft && draft.results.length < draft.questionIds.length)

  useEffect(() => {
    let composing = false
    const started = () => { composing = true }
    const ended = () => { composing = false }
    const key = (event: KeyboardEvent) => {
      if (composing || event.isComposing || event.keyCode === 229 || event.defaultPrevented) return
      if (event.key.toLowerCase() === 'k' && (event.metaKey || event.ctrlKey) && !event.altKey && !inQuestion) {
        event.preventDefault()
        setPalette(true)
      }
      if (event.key === 'Escape' && !palette && focused) setFocus(false)
    }
    document.addEventListener('compositionstart', started)
    document.addEventListener('compositionend', ended)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('compositionstart', started)
      document.removeEventListener('compositionend', ended)
      document.removeEventListener('keydown', key)
    }
  }, [inQuestion, focused, palette])
  useEffect(() => {
    if (!studying) setFocus(false)
  }, [studying])

  return <>
    <a className="skip-link" href="#main">Bỏ qua điều hướng</a>
    <header className="masthead">
      <Link className="brand" to="/"><img src="/logo.png" width="38" height="38" alt="" />Học Tiếng Nhật</Link>
      <div className="badges"><span className="badge">🔥 {daily.streak} ngày</span><Link className="badge" to="/on-tap">{daily.due} cần ôn</Link></div>
      <div className="workspace-toolbar" aria-label="Công cụ workspace">
        {!focused && <button type="button" aria-controls="workspace-navigation" aria-expanded={!collapsed}
          onClick={() => setCollapsed(!collapsed)}><span aria-hidden="true">☰</span><span className="sr">{collapsed ? 'Mở điều hướng' : 'Thu gọn điều hướng'}</span></button>}
        {!inQuestion && <button ref={paletteButton} type="button" aria-keyshortcuts="Control+K Meta+K" onClick={() => setPalette(true)}>
          <span aria-hidden="true">⌕</span><span className="sr">Tìm trang hoặc kiến thức</span> <kbd>Ctrl / ⌘ K</kbd></button>}
        {studying && <button type="button" aria-pressed={focused} onClick={() => setFocus(!focused)}>
          {focused ? 'Thoát tập trung' : 'Chế độ tập trung'}</button>}
        {!focused && <Link to={account.owner ? '/on-tap' : '/ca-nhan'}>Đồng bộ</Link>}
      </div>
    </header>
    {!online && <p className="workspace-message" role="status">Mất kết nối. Bản nháp và lượt chờ đồng bộ vẫn được giữ trên thiết bị. Kết nối lại để học và đồng bộ.</p>}
    {workspace.failed && <p className="workspace-message" role="status">Chưa lưu được dữ liệu workspace trên máy.</p>}
    <div className={focused || collapsed ? 'workspace workspace-wide' : 'workspace'}>
      <nav id="workspace-navigation" aria-label="Điều hướng chính" hidden={focused || collapsed}>
        {sections.map(({ path, label }, i) => <NavLink key={path} to={path} end={path !== '/kham-pha' && path !== '/hoc'}><svg aria-hidden="true" viewBox="0 0 24 24"><path d={icons[i]} /></svg>{label}</NavLink>)}
      </nav>
      <main id="main" tabIndex={-1}>
        <Routes>
          <Route path="/" element={<Today daily={daily} account={account} workspace={workspace} online={online} />} />
          <Route path="/ca-nhan" element={<AccountScreen account={account} theme={theme} />} />
          <Route path="/lien-he" element={<Contact key={location.search + (account.owner?.ownerId ?? 'guest')} owner={account.owner} />} />
          <Route path="/trang-thai" element={<ServiceStatus />} />
          <Route path="/quyen-du-lieu" element={<DataRights account={account} workspace={workspace} />} />
          <Route path="/dang-ky" element={<Registration account={account} />} />
          <Route path="/admin" element={<AdminScreen account={account} />} />
          <Route path="/components" element={<ComponentDemo />} />
          <Route path="/kham-pha/*" element={<Explorer owner={account.owner} workspace={workspace} online={online} />} />
          <Route path="/ghi-chu" element={<NotebookScreen owner={account.owner} online={online} workspace={workspace}
            addCard={async (front, back) => {
              const guid = crypto.randomUUID()
              await workspace.update((state) => {
                const decks = state.decks ?? []
                const existing = decks.find((deck) => deck.name === 'Từ ghi chú')
                const target = existing ?? newDeck('Từ ghi chú')
                const { deck } = addPackage(target, { media: [], notes: [{ guid, reversed: false, front: plainField(front), back: plainField(back) }] })
                return { ...state, decks: existing ? decks.map((item) => item.id === existing.id ? deck : item) : [...decks, deck] }
              })
            }} />} />
          <Route path="/bo-the" element={<DeckScreen workspace={workspace} />} />
          <Route path="/thong-ke" element={<EvaluationScreen workspace={workspace} />} />
          <Route path="/lich-hoc" element={<StudyCalendar account={account} workspace={workspace} />} />
          <Route path="/lo-trinh" element={<Curriculum owner={account.owner} workspace={workspace} online={online} />} />
          <Route path="/on-tap" element={<MemoryScreen account={account} workspace={workspace} online={online} />} />
          <Route path="/luyen-jlpt" element={<JLPTScreen owner={account.owner} key={account.owner?.ownerId ?? 'guest'} workspace={workspace} />} />
          <Route path="/hoc/ky-nang" element={<Skills key={account.owner?.ownerId} owner={account.owner} />} />
          <Route path="/hoc" element={<ExerciseScreen streak={daily.streak} account={account} workspace={workspace} online={online} />} />
          <Route path="*" element={<><h1>Không tìm thấy trang</h1><Link to="/">Về Hôm nay</Link></>} />
        </Routes>
      </main>
    </div>
    {daily.celebrate && <><Confetti /><div role="status" className="toast">🎉 Bạn đã đạt mục tiêu ngày!</div></>}
    {palette && <SearchPalette owner={account.owner} online={online} trigger={() => paletteButton.current} onClose={() => setPalette(false)} />}
  </>
}
