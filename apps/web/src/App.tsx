import { Confetti, useDaily } from './Daily'
import { useEffect, useRef, useState } from 'react'
import { Link, Route, Routes, useLocation, useNavigate, useNavigationType } from 'react-router'
import { searchKey } from '@htn/content'
import { AccountScreen, AdminScreen, ThemeButton, useTheme } from './Account'
import { LessonScreen, Roadmap } from './Roadmap'
import { ComponentDemo } from './Japanese'
import { ExerciseScreen } from './ExerciseScreen'
import { Explorer } from './Knowledge'
import { NotebookScreen } from './NotebookScreen'
import { EvaluationScreen } from './EvaluationScreen'
import { DataRights } from './DataRights'
import { DeckScreen } from './DeckScreen'
import { addPackage, newDeck, plainField } from './personal-deck'
import { MemoryScreen } from './MemoryScreen'
import { Home } from './Home'
import { StudyCalendar } from './StudyCalendar'
import { Contact, Registration, ServiceStatus } from './Community'
import { JLPTScreen } from './JLPTScreen'
import { Skills } from './Skills'
import { contentLogin, searchPaletteEntries } from './content'
import { RubyProvider } from './Ruby'
import { useAccount } from './use-account'
import { useCourseSync } from './use-course-sync'
import { useWorkspace } from './workspace'
import { Icon } from './art'
import { areaOf, areas, pages as allPages, tabOf } from './nav'
import { useStudy } from './use-study'
import type { Study } from './use-study'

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

function SearchPalette({ online, trigger, onClose, study }: { study: Study; online: boolean; trigger: () => HTMLElement | null; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [query, setQuery] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const composing = useRef(false)
  const ended = useRef(-Infinity)
  const navigate = useNavigate()
  const pages = allPages.filter((page) => searchKey(page.label).includes(searchKey(query)))
  const matches = online && query.trim() ? searchPaletteEntries(study.pack?.entries ?? [], query).slice(0, 12) : []
  useEffect(() => {
    const node = dialog.current
    if (node && !node.open) node.showModal()
    input.current?.focus()
    return () => {
      if (node?.open) node.close()
      trigger()?.focus()
    }
  }, [])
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
      : study.status === 'guest' ? <p>{contentLogin}</p> : study.status === 'failed' ? <p>Chưa tải được kết quả học liệu.</p> : null}</div>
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
  useCourseSync(account.owner, workspace, online)
  const location = useLocation()
  const daily = useDaily(account, location.key)
  const study = useStudy(account, workspace, daily, online)
  const area = areaOf(location.pathname)
  const tab = area && tabOf(area, location.pathname)
  const [focus, setFocus] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [palette, setPalette] = useState(false)
  const paletteButton = useRef<HTMLButtonElement>(null)
  const studying = location.pathname === '/hoc'
  const focused = studying && focus
  const draft = workspace.state.drafts[new URLSearchParams(location.search).get('nhap') ?? '']
  // The exercise panel owns in-question lookups so assisted evidence is written with the same draft.
  const inQuestion = studying && Boolean(draft && draft.results.length < draft.questionIds.length)
  const inCards = location.pathname === '/on-tap' && ['the', 'bai', 'kiem-tra', 'muc'].some((key) => new URLSearchParams(location.search).has(key))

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
  const move = useNavigationType()
  useEffect(() => {
    if (move !== 'POP') window.scrollTo(0, 0)
  }, [location.pathname])

  return <RubyProvider entries={study.pack?.entries}>
    <a className="skip-link" href="#main">Bỏ qua điều hướng</a>
    <header className="masthead">
      <Link className="brand" to="/"><img src="/logo.png" width="38" height="38" alt="" /><span>Học Tiếng Nhật</span></Link>
      <div className="badges"><span className="badge"><Icon name="flame" />{daily.streak} ngày</span><Link className="badge" to="/on-tap">{daily.due} cần ôn</Link></div>
      <div className="workspace-toolbar" aria-label="Công cụ workspace">
        {!focused && <button type="button" className="wide-only" aria-controls="workspace-navigation" aria-expanded={!collapsed}
          onClick={() => setCollapsed(!collapsed)}><Icon name="menu" /><span className="sr">{collapsed ? 'Mở điều hướng' : 'Thu gọn điều hướng'}</span></button>}
        {!inQuestion && <button ref={paletteButton} type="button" aria-keyshortcuts="Control+K Meta+K" onClick={() => setPalette(true)}>
          <Icon name="search" /><span className="sr">Tìm trang hoặc kiến thức</span> <kbd>Ctrl / ⌘ K</kbd></button>}
        <ThemeButton {...theme} />
        {studying && <button type="button" className={focused ? undefined : 'wide-only'} aria-pressed={focused} onClick={() => setFocus(!focused)}>
          {focused ? 'Thoát tập trung' : 'Chế độ tập trung'}</button>}
        {!focused && <Link className="wide-only" to={account.owner ? '/on-tap' : '/ca-nhan'}>Đồng bộ</Link>}
      </div>
    </header>
    {!online && <p className="workspace-message" role="status">Mất kết nối. Bản nháp và lượt chờ đồng bộ vẫn được giữ trên thiết bị. Kết nối lại để học và đồng bộ.</p>}
    {workspace.failed && <p className="workspace-message" role="status">Chưa lưu được dữ liệu workspace trên máy.</p>}
    <div className={focused || collapsed ? 'workspace workspace-wide' : 'workspace'} data-level={study.lesson?.level ?? workspace.state.level ?? 'N5'}>
      <nav id="workspace-navigation" aria-label="Điều hướng chính" hidden={focused || collapsed}>
        {areas.map((item) => <Link key={item.path} to={item.path}
          aria-current={item !== area ? undefined : item.path === location.pathname ? 'page' : 'true'}>
          <Icon name={item.icon} />{item.label}</Link>)}
      </nav>
      <main id="main" tabIndex={-1}>
        {area && area.tabs.length > 0 && !focused && !inQuestion && !inCards && <nav className="tabs" aria-label="Trong mục">
          {area.tabs.map((item) => <Link key={item.path} to={item.path} aria-current={item === tab ? 'page' : undefined}>{item.label}</Link>)}
        </nav>}
        <Routes>
          <Route path="/" element={<Home study={study} workspace={workspace} />} />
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
          <Route path="/thong-ke" element={<EvaluationScreen workspace={workspace} study={study} daily={daily} />} />
          <Route path="/lich-hoc" element={<StudyCalendar account={account} workspace={workspace} />} />
          <Route path="/lo-trinh" element={<Roadmap study={study} workspace={workspace} />} />
          <Route path="/lo-trinh/:n" element={<LessonScreen key={location.pathname} study={study} workspace={workspace} />} />
          <Route path="/lo-trinh/:n/mini-test" element={<LessonScreen key={location.key} test study={study} workspace={workspace} />} />
          <Route path="/on-tap" element={<MemoryScreen study={study} daily={daily} account={account} workspace={workspace} online={online} />} />
          <Route path="/luyen-jlpt" element={<JLPTScreen owner={account.owner} key={account.owner?.ownerId ?? 'guest'} workspace={workspace} />} />
          <Route path="/hoc/ky-nang" element={<Skills key={account.owner?.ownerId} owner={account.owner} level={study.lesson?.level ?? workspace.state.level ?? 'N5'} />} />
          <Route path="/hoc" element={<ExerciseScreen study={study} streak={daily.streak} account={account} workspace={workspace} online={online} />} />
          <Route path="*" element={<><h1>Không tìm thấy trang</h1><Link to="/">Về trang chủ</Link></>} />
        </Routes>
      </main>
    </div>
    {daily.celebrate && <><Confetti /><div role="status" className="toast"><Icon name="flame" /> Bạn đã đạt mục tiêu ngày!</div></>}
    {palette && <SearchPalette study={study} online={online} trigger={() => paletteButton.current} onClose={() => setPalette(false)} />}
  </RubyProvider>
}
