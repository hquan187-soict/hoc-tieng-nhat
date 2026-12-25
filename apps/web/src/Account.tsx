import { DailyGoal, read } from './Daily'
import { useEffect, useState } from 'react'
import type { SubmitEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { isObject, isUuid } from '@htn/contracts'
import { accountRequest, readSession } from './auth'
import type { useAccount } from './use-account'
import { Icon } from './art'
import { RubyControl } from './Ruby'
import { OpsAdmin } from './OpsAdmin'
import { ContentAdmin } from './ContentAdmin'

type Account = ReturnType<typeof useAccount>
type Theme = 'system' | 'light' | 'dark'

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      const saved = localStorage.getItem('htn-theme')
      if (saved === 'light' || saved === 'dark') return saved
    } catch { /* The system preference still works with storage disabled. */ }
    return 'system'
  })
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    try { localStorage.setItem('htn-theme', theme) } catch { /* Preference is session-only. */ }
  }, [theme])
  return { theme, setTheme }
}

/** One tap between day and night. "Theo hệ thống" stays in the settings. */
export function ThemeButton({ theme, setTheme }: ReturnType<typeof useTheme>) {
  const [system, setSystem] = useState(false)
  useEffect(() => {
    const query = matchMedia('(prefers-color-scheme: dark)')
    const change = () => setSystem(query.matches)
    change()
    query.addEventListener('change', change)
    return () => query.removeEventListener('change', change)
  }, [])
  const dark = theme === 'system' ? system : theme === 'dark'
  return <button type="button" onClick={() => setTheme(dark ? 'light' : 'dark')}>
    <Icon name={dark ? 'sun' : 'moon'} /><span className="sr">Đổi sang nền {dark ? 'sáng' : 'tối'}</span></button>
}

function ThemeControl({ theme, setTheme }: ReturnType<typeof useTheme>) {
  return (
    <label className="field">Giao diện
      <select value={theme} onChange={(event) => setTheme(event.target.value as Theme)}>
        <option value="system">Theo hệ thống</option>
        <option value="light">Sáng</option>
        <option value="dark">Tối</option>
      </select>
    </label>
  )
}

export function AccountScreen({ account, theme }: { account: Account; theme: ReturnType<typeof useTheme> }) {
  const navigate = useNavigate()
  const [visible, setVisible] = useState(false)
  const [params] = useSearchParams()
  const draft = params.get('nhap')
  useEffect(() => {
    if (isUuid(draft) && account.owner && !account.pending) {
      void navigate('/hoc?nhap=' + draft, { replace: true })
    }
  }, [draft, account.owner?.ownerId, account.pending, navigate])

  async function login(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const password = form.elements.namedItem('password')
    if (password instanceof HTMLInputElement) password.value = ''
    await account.signIn(String(data.get('email')).trim(), String(data.get('password')), data.has('remember'))
  }

  return (
    <>
      <h1>Tài khoản</h1>
      <div className="settings-grid personal">
        <section className="panel login-card" aria-labelledby="account-heading">
          <h2 id="account-heading">{account.owner ? 'Phiên đăng nhập' : 'Chào bạn!'}</h2>
          {account.owner ? (
            <>
              <p>Đã đăng nhập.</p>
              <strong className="account-email">{account.owner.email}</strong>
              <p role="status">{account.pending ? 'Đang xử lý…' : account.status || (account.retry ? 'Chờ đồng bộ' : 'Sẵn sàng đồng bộ')}</p>
              <div className="actions">
                {account.owner.access === 'owner' && <button type="button" className="primary" disabled={account.pending} onClick={account.syncNow}>Đồng bộ ngay</button>}
                {account.retry && <button type="button" disabled={account.pending} onClick={account.retryImport}>Thử nhập lại</button>}
                <button type="button" disabled={account.pending} onClick={account.signOut}>Đăng xuất</button>
                {account.owner.access !== 'owner' && <Link to="/admin">Quản trị</Link>}
              </div>
            </>
          ) : (
            <>
              <p>Bạn đang dùng chế độ khách. Lượt học được giữ trên thiết bị này.</p>
              <form className="fields" onSubmit={login}>
                <div className="login-pill">
                  <svg aria-hidden="true" viewBox="0 0 24 24"><rect x="2" y="5" width="20" height="14" rx="3"/><path d="M3 7l9 6 9-6"/></svg>
                  <input aria-label="Email" placeholder="Email" name="email" type="email" maxLength={254} required autoComplete="username" />
                </div>
                <div className="login-pill">
                  <svg aria-hidden="true" viewBox="0 0 24 24"><rect x="4" y="10" width="16" height="12" rx="3"/><path d="M7 10V7a5 5 0 0 1 10 0v3m-5 5v2"/></svg>
                  <input aria-label="Mật khẩu" placeholder="Mật khẩu" name="password" type={visible ? 'text' : 'password'} maxLength={1024} required autoComplete="current-password" />
                  <button type="button" aria-label={visible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'} onClick={() => setVisible(!visible)}>
                    <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M2 12Q12 -3 22 12Q12 27 2 12Z"/><circle cx="12" cy="12" r="3"/>{visible && <path d="M3 3l18 18"/>}</svg>
                  </button>
                </div>
                {account.status && <div role="status">{account.status}</div>}
                <label className="remember">Ghi nhớ đăng nhập<input name="remember" type="checkbox" role="switch" defaultChecked /></label>
                <button className="primary login-submit" disabled={account.pending}>{account.pending ? 'Đang đăng nhập…' : 'Đăng nhập'}</button>
              </form>
            </>
          )}
        </section>
        <section className="panel" aria-labelledby="settings-heading">
          <h2 id="settings-heading">Cài đặt</h2>
          <ThemeControl {...theme} />
          <RubyControl />
          <DailyGoal />
          <label className="field">Chấm thẻ
            <select defaultValue={read('htn-rating') ?? 'buttons'} onChange={e => localStorage.setItem('htn-rating', e.target.value)}>
              <option value="buttons">Nút</option><option value="swipe">Vuốt</option>
            </select>
          </label>
          <p><Link to="/quyen-du-lieu">Quyền dữ liệu</Link></p>
          <p><Link to="/components">Mẫu giao diện</Link></p>
          <details>
            <summary>Nguồn học liệu</summary>
            <p>Từ điển JMdict và KANJIDIC2 của James William Breen và <a href="https://www.edrdg.org/edrdg/licence.html">EDRDG</a>, chọn lọc và dịch sang tiếng Việt theo <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>.</p>
            <p>Nhãn cấp độ tham khảo <a href="https://github.com/evanclan/OpenJLPT/blob/v0.2.0/NOTICE.md">OpenJLPT</a>, Jonathan Waller và EDRDG.</p>
            <p>Hình minh họa: All emojis designed by <a href="https://openmoji.org/">OpenMoji</a> – the open-source emoji and icon project. License: <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>.</p>
          </details>
        </section>
      </div>
    </>
  )
}

export function AdminScreen({ account }: { account: Account }) {
  const owner = account.owner
  const [factorId, setFactorId] = useState<string>()
  const [setupCode, setSetupCode] = useState<string>()
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [granted, setGranted] = useState(false)
  const [message, setMessage] = useState('')

  async function perform(action: () => Promise<void>) {
    setBusy(true)
    setMessage('')
    try { await action() } catch { setMessage('Không xác thực được. Kiểm tra mã hoặc thử lại.') }
    finally { setBusy(false) }
  }

  if (!owner || owner.access === 'owner') {
    return <><h1>Quản trị</h1><p>Trang này cần quyền quản trị.</p><Link to="/ca-nhan">Về Tài khoản</Link></>
  }

  const mfaOwner = owner
  async function check() {
    await perform(async () => {
      if (mfaOwner.access === 'admin') {
        await accountRequest('admin', mfaOwner)
        setGranted(true)
        return
      }
      const data = await accountRequest('auth/mfa', mfaOwner)
      if (!isObject(data) || !Array.isArray(data.factorIds)) throw new Error()
      setFactorId(data.factorIds.find(isUuid))
      setLoaded(true)
    })
  }

  async function enroll() {
    await perform(async () => {
      const data = await accountRequest('auth/mfa/enroll', mfaOwner, {})
      if (!isObject(data) || !isUuid(data.factorId) || typeof data.setupCode !== 'string') throw new Error()
      setFactorId(data.factorId)
      setSetupCode(data.setupCode)
    })
  }

  async function verify(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const code = String(new FormData(form).get('code'))
    form.reset()
    await perform(async () => {
      const verified = readSession(await accountRequest('auth/mfa/verify', mfaOwner, { factorId, code }))
      if (verified.ownerId !== mfaOwner.ownerId || verified.access !== 'admin') throw new Error()
      await accountRequest('admin', verified)
      setSetupCode(undefined)
      await account.activate(verified)
      setGranted(true)
    })
  }

  return (
    <>
      <h1>Quản trị</h1>
      <section className="panel" aria-labelledby="mfa-heading">
        <h2 id="mfa-heading">Xác thực quản trị</h2>
        {owner.access === 'needs_mfa' && <button type="button" disabled={busy} onClick={account.signOut}>Đăng xuất</button>}
        {!loaded && !granted && <button type="button" onClick={check} disabled={busy}>Kiểm tra quyền truy cập</button>}
        {loaded && !factorId && <button type="button" onClick={enroll} disabled={busy}>Thiết lập ứng dụng tạo mã</button>}
        {!granted && factorId && (
          <form className="fields" onSubmit={verify}>
            {setupCode && <p>Nhập khóa này vào ứng dụng xác thực <code className="setup-code">{setupCode}</code></p>}
            <label className="field">Mã xác thực 6 số
              <input name="code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required />
            </label>
            <button className="primary" disabled={busy}>Xác thực</button>
          </form>
        )}
        <p role="status">{busy ? 'Đang kiểm tra…' : granted ? 'Đã xác thực quyền quản trị.' : message}</p>
      </section>
      {granted && owner.access === 'admin' && <>
        <ContentAdmin owner={owner} />
        <OpsAdmin owner={owner} />
      </>}
    </>
  )
}
