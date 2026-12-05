import { Link, NavLink, Route, Routes } from 'react-router'

const sections = [
  { path: '/', label: 'Hôm nay' },
  { path: '/hoc', label: 'Học', empty: 'Chưa có bài học.' },
  { path: '/on-tap', label: 'Ôn tập', empty: 'Chưa có lượt ôn đến hạn.' },
  { path: '/kham-pha', label: 'Khám phá', empty: 'Chưa có học liệu để khám phá.' },
  { path: '/ca-nhan', label: 'Cá nhân', empty: 'Chưa có hồ sơ học tập.' },
]

export function App() {
  return (
    <>
      <a className="skip-link" href="#main">Bỏ qua điều hướng</a>
      <header className="masthead">
        <Link className="brand" to="/">
          <span lang="ja" aria-hidden="true">日</span>
          Học Tiếng Nhật
        </Link>
      </header>
      <div className="workspace">
        <nav aria-label="Điều hướng chính">
          {sections.map(({ path, label }) => (
            <NavLink key={path} to={path} end>{label}</NavLink>
          ))}
        </nav>
        <main id="main" tabIndex={-1}>
          <Routes>
            <Route path="/" element={
              <>
                <h1>Hôm nay</h1>
                <section className="plan" aria-labelledby="today-plan">
                  <h2 id="today-plan">Kế hoạch hôm nay</h2>
                  <p>Chưa có lượt ôn đến hạn.</p>
                  <Link className="primary" to="/kham-pha">Khám phá học liệu</Link>
                </section>
              </>
            } />
            {sections.slice(1).map(({ path, label, empty }) => (
              <Route key={path} path={path} element={<><h1>{label}</h1><p>{empty}</p></>} />
            ))}
            <Route path="*" element={<><h1>Không tìm thấy trang</h1><Link to="/">Về Hôm nay</Link></>} />
          </Routes>
        </main>
      </div>
    </>
  )
}
