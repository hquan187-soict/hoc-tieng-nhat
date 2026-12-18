import { useEffect, useState } from 'react'
import type { SubmitEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { isObject, isUuid } from '@htn/contracts'
import { accountRequest, readSession } from './auth'
import type { useAccount } from './use-account'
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
    await account.signIn(String(data.get('email')).trim(), String(data.get('password')))
  }

  return (
    <>
      <h1>Cá nhân</h1>
      <div className="settings-grid">
        <section className="panel" aria-labelledby="account-heading">
          <h2 id="account-heading">Tài khoản</h2>
          {account.owner ? (
            <>
              <p>Đã đăng nhập.</p>
              <div className="actions">
                {account.retry && <button type="button" disabled={account.pending} onClick={account.retryImport}>Thử nhập lại</button>}
                <button type="button" disabled={account.pending} onClick={account.signOut}>Đăng xuất</button>
                {account.owner.access !== 'owner' && <Link to="/admin">Quản trị</Link>}
              </div>
            </>
          ) : (
            <>
              <p>Bạn đang dùng chế độ khách. Lượt học được giữ trên thiết bị này.</p>
              <form className="fields" onSubmit={login}>
                <label className="field">Email
                  <input name="email" type="email" maxLength={254} required autoComplete="username" />
                </label>
                <label className="field">Mật khẩu
                  <input name="password" type="password" maxLength={1024} required autoComplete="current-password" />
                </label>
                <button className="primary" disabled={account.pending}>Đăng nhập</button>
              </form>
            </>
          )}
          <p role="status">{account.pending ? 'Đang xử lý…' : account.status}</p>
        </section>
        <section className="panel" aria-labelledby="settings-heading">
          <h2 id="settings-heading">Cài đặt</h2>
          <ThemeControl {...theme} />
          <p><Link to="/quyen-du-lieu">Quyền dữ liệu</Link></p>
          <p><Link to="/components">Mẫu giao diện</Link></p>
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
    return <><h1>Quản trị</h1><p>Trang này cần quyền quản trị.</p><Link to="/ca-nhan">Về Cá nhân</Link></>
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
