import { useState } from 'react'
import { isObject } from '@htn/contracts'
import { accountRequest } from './auth'
import type { OwnerSession } from './auth'

type Overview = {
  fixture: boolean; enabled: boolean; cap: number; learners: number
  status: { service: string; registration: string }
  meters: { metric: string; used: number | null; limit: number | null; threshold: number | null }[]
  users: { id: string; email: string; locked: boolean }[]
  feedback: { id: string; kind: string; item_id: string | null; item_version: number | null; reply_email: string | null; message: string }[]
}

const metrics: Record<string, string> = {
  worker_requests: 'Yêu cầu Worker', worker_cpu: 'CPU Worker',
  supabase_database: 'Database Supabase', supabase_storage: 'Storage Supabase',
  supabase_egress: 'Egress Supabase', supabase_active_users: 'Người dùng hoạt động Supabase',
}
const gate: Record<string, string> = { open: 'Nhận theo lời mời', closed: 'Đóng', quota: 'Chạm ngưỡng quota', capacity: 'Đủ số tài khoản', unavailable: 'Thiếu số liệu mới' }
const kinds: Record<string, string> = { contact: 'Liên hệ', feedback: 'Góp ý', content: 'Báo lỗi học liệu' }

export function OpsAdmin({ owner }: { owner: OwnerSession }) {
  const [data, setData] = useState<Overview>()
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')
  async function run(action?: () => Promise<unknown>) {
    if (loading) return
    setLoading(true)
    setMessage('')
    try {
      if (action) await action()
      const value = await accountRequest('admin/ops?q=' + encodeURIComponent(query.trim()), owner)
      if (!isObject(value) || !isObject(value.status) || !Array.isArray(value.meters) ||
          !Array.isArray(value.users) || !Array.isArray(value.feedback)) throw new Error()
      setData(value as Overview)
      if (action) setMessage('Đã lưu thay đổi.')
    } catch {
      setData(undefined)
      setMessage('Chưa tải được vận hành hoặc phiên quản trị đã hết quyền.')
    } finally { setLoading(false) }
  }

  return <section className="panel" aria-labelledby="ops-heading">
    <h2 id="ops-heading">Người dùng và vận hành</h2>
    <form className="fields" onSubmit={(event) => { event.preventDefault(); void run() }}>
      <label className="field">Tìm tài khoản theo email
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} maxLength={254} />
      </label>
      <p>Tìm từ 2 ký tự. Bỏ trống để chỉ tải trạng thái và phản hồi.</p>
      <button disabled={loading}>Tải vận hành</button>
    </form>
    <p role="status">{loading ? 'Đang cập nhật vận hành…' : message}</p>
    {data && <>
      <h3>Đăng ký và hạn mức {data.fixture && '· Dữ liệu giả'}</h3>
      <p>{data.learners}/{data.cap} tài khoản người học · {gate[data.status.registration] ?? 'Chưa xác định'}</p>
      <ul>{data.meters.map((meter) => <li key={meter.metric}>{metrics[meter.metric]} · {
        meter.threshold === null ? 'Thiếu số liệu mới' : meter.used + '/' + meter.limit + (meter.threshold ? ' · Ngưỡng ' + meter.threshold + '%' : '')
      }</li>)}</ul>
      {data.fixture && <form key={JSON.stringify([data.enabled, data.cap, data.status.service])} className="fields"
        onSubmit={(event) => {
          event.preventDefault()
          const values = new FormData(event.currentTarget)
          void run(() => accountRequest('admin/ops/settings', owner, {
            enabled: values.has('enabled'), cap: Number(values.get('cap')), service: values.get('service'),
          }))
        }}>
        <label className="check"><input type="checkbox" name="enabled" defaultChecked={data.enabled} />Nhận lời mời local</label>
        <label className="field">Số tài khoản tối đa<input name="cap" type="number" min={1} max={100} defaultValue={data.cap} required /></label>
        <label className="field">Trạng thái công khai<select name="service" defaultValue={data.status.service}>
          <option value="operational">Đang hoạt động</option><option value="maintenance">Đang bảo trì</option>
          <option value="disrupted">Đang gián đoạn</option>
        </select></label>
        <button disabled={loading}>Lưu cài đặt local</button>
      </form>}
      <h3>Kết quả tìm tài khoản</h3>
      {data.users.length ? <ul>{data.users.map((user) => <li key={user.id}>
        <p>{user.email} · {user.locked ? 'Đã khóa' : 'Đang hoạt động'}</p>
        <button disabled={loading} onClick={() => void run(() => accountRequest('admin/ops/lock', owner, {
          userId: user.id, locked: !user.locked,
        }))}>{user.locked ? 'Mở khóa' : 'Khóa'} <span className="sr-only">{user.email}</span></button>
      </li>)}</ul> : <p>Chưa có tài khoản phù hợp.</p>}
      <h3>Phản hồi gần đây</h3>
      {data.feedback.length ? <ul>{data.feedback.map((item) => <li key={item.id}>
        <strong>{kinds[item.kind]}</strong>
        {item.item_id && <p>{item.item_id} · Bản {item.item_version}</p>}
        {item.reply_email && <p>{item.reply_email}</p>}
        <p className="source-reference">{item.message}</p>
      </li>)}</ul> : <p>Chưa có phản hồi.</p>}
    </>}
  </section>
}
