import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { isObject } from '@htn/contracts'
import { accountRequest } from './auth'
import type { OwnerSession } from './auth'
import type { useAccount } from './use-account'

const serviceLabels = { operational: 'Đang hoạt động', maintenance: 'Đang bảo trì', disrupted: 'Đang gián đoạn' }
const registrationLabels: Record<string, string> = {
  closed: 'Đăng ký đang đóng.', quota: 'Đăng ký tạm đóng do đã chạm ngưỡng hạn mức.',
  capacity: 'Đăng ký tạm đóng do đã đủ số tài khoản.', unavailable: 'Đăng ký tạm đóng vì chưa có số liệu hạn mức mới.',
  open: 'Đang nhận tài khoản theo lời mời.',
}

type Status = { service: keyof typeof serviceLabels; registration: string }

function readStatus(value: unknown): Status {
  if (!isObject(value) || typeof value.service !== 'string' || !Object.hasOwn(serviceLabels, value.service) ||
      typeof value.registration !== 'string' || !Object.hasOwn(registrationLabels, value.registration)) throw new Error()
  return value as Status
}

function usePublicStatus() {
  const [status, setStatus] = useState<Status>()
  const [error, setError] = useState(false)
  useEffect(() => {
    let active = true
    void accountRequest('community/status').then(readStatus).then(
      (value) => { if (active) setStatus(value) }, () => { if (active) setError(true) },
    )
    return () => { active = false }
  }, [])
  return { status, error }
}

export function ServiceStatus() {
  const { status, error } = usePublicStatus()
  return <>
    <h1>Trạng thái dịch vụ</h1>
    <section className="panel">
      <h2>Dịch vụ và đăng ký</h2>
      <div role="status">
        {status ? <><p>{serviceLabels[status.service]}</p><p>{registrationLabels[status.registration]}</p></>
          : <p>{error ? 'Chưa đọc được trạng thái. Đăng ký tạm đóng.' : 'Đang kiểm tra…'}</p>}
      </div>
      {status?.registration === 'open' && <Link to="/dang-ky">Mở đăng ký theo lời mời</Link>}
      <p><Link to="/luyen-jlpt">Luyện đề mẫu với tư cách khách</Link></p>
    </section>
    <section className="panel">
      <h2>Nhật ký thay đổi</h2>
      <h3><time dateTime="2026-12-08">08/12/2026</time> · Bản kiểm thử local</h3>
      <p>Thêm luyện JLPT với đề mẫu, kênh liên hệ và trang quyền dữ liệu.</p>
    </section>
  </>
}

export function Registration({ account }: { account: ReturnType<typeof useAccount> }) {
  const { status, error } = usePublicStatus()
  return <>
    <h1>Đăng ký theo lời mời</h1>
    <section className="panel fields">
      {account.owner ? <p role="status">Tài khoản đã hoạt động. <Link to="/ca-nhan">Về Tài khoản</Link></p>
        : status?.registration === 'open' ? <>
          <p>Dùng tài khoản thử đã được cấp trong môi trường local.</p>
          <form className="fields" onSubmit={(event) => {
            event.preventDefault()
            const form = event.currentTarget
            const data = new FormData(form)
            form.reset()
            void account.signIn(String(data.get('email')), String(data.get('password')), true)
          }}>
            <label className="field">Email<input type="email" name="email" autoComplete="username" maxLength={254} required /></label>
            <label className="field">Mật khẩu<input type="password" name="password" autoComplete="current-password" maxLength={1024} required /></label>
            <button className="primary" disabled={account.pending}>Kích hoạt tài khoản</button>
          </form>
          <p role="status">{account.status}</p>
        </> : <p role="status">{status ? registrationLabels[status.registration]
          : error ? 'Chưa đọc được trạng thái. Đăng ký tạm đóng.' : 'Đang kiểm tra…'}</p>}
      <Link to="/luyen-jlpt">Tiếp tục với chế độ khách</Link>
    </section>
  </>
}

export function Contact({ owner }: { owner?: OwnerSession }) {
  const [params] = useSearchParams()
  const item = params.get('muc')
  const version = Number(params.get('ban'))
  const report = Boolean(item && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(item) && Number.isSafeInteger(version) && version > 0)
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState('')
  return <>
    <h1>{report ? 'Báo lỗi học liệu' : 'Liên hệ và góp ý'}</h1>
    <section className="panel">
      {report && !owner ? <p>Cần <Link to="/ca-nhan">đăng nhập</Link> để báo lỗi học liệu.</p>
        : <form className="fields" onSubmit={async (event) => {
          event.preventDefault()
          if (pending) return
          const form = event.currentTarget
          const values = new FormData(form)
          const email = values.get('email')
          setPending(true)
          setMessage('')
          try {
            await accountRequest('community/feedback', owner, {
              kind: report ? 'content' : values.get('kind'), message: String(values.get('message')),
              ...(report ? { item, version } : email ? { email } : {}),
            })
            form.reset()
            setMessage('Đã nhận.')
          } catch (error) {
            setMessage(error instanceof Error && error.message === 'Thử lại sau ít phút.'
              ? 'Bạn đã gửi quá nhiều yêu cầu. Thử lại sau ít phút.' : 'Chưa gửi được. Hãy kiểm tra thông tin và thử lại.')
          } finally { setPending(false) }
        }}>
          {report ? <p>Bạn đang báo lỗi cho mục {item}.</p> : <>
            <label className="field">Loại yêu cầu<select name="kind"><option value="contact">Liên hệ</option>
              <option value="feedback">Góp ý chung</option></select></label>
            <label className="field">Email phản hồi (không bắt buộc)<input name="email" type="email" maxLength={254} /></label>
          </>}
          <label className="field">Nội dung<textarea name="message" rows={5} maxLength={1000} required /></label>
          <button className="primary" disabled={pending}>{pending ? 'Đang gửi…' : 'Gửi'}</button>
        </form>}
      {message && <p role="status">{message}</p>}
    </section>
  </>
}
