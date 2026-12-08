import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { isObject } from '@htn/contracts'
import { accountRequest } from './auth'
import { exportAccount } from './account-archive'
import { ResearchConsentPanel } from './EvaluationScreen'
import type { useAccount } from './use-account'
import type { Workspace } from './workspace'

export function DataRights({ account, workspace }: { account: ReturnType<typeof useAccount>; workspace: Workspace }) {
  const [deletion, setDeletion] = useState<'eligible' | 'requested' | 'unavailable'>()
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const owner = account.owner
  useEffect(() => {
    setDeletion(undefined)
    if (!owner) return
    let active = true
    void accountRequest('auth/delete', owner).then((value) => {
      if (active && isObject(value)) setDeletion(value.requested === true ? 'requested' : value.eligible === true ? 'eligible' : 'unavailable')
    }, () => { if (active) setDeletion('unavailable') })
    return () => { active = false }
  }, [owner])

  async function perform(action: () => Promise<void>, success: string, failure: string) {
    if (busy) return
    setBusy(true)
    setStatus('')
    try { await action(); setStatus(success) }
    catch { setStatus(failure) }
    finally { setBusy(false) }
  }

  return <>
    <h1>Quyền dữ liệu</h1>
    <section className="panel">
      <h2>Dữ liệu dùng để học</h2>
      <p>Ứng dụng lưu tiến độ, bản nháp, ghi chú và hàng đợi đồng bộ để tiếp tục học. Tài khoản dùng địa chỉ email.
        Một số dữ liệu chỉ có trên thiết bị đã tạo bản đó.</p>
      <p>Luồng xóa tài khoản hiện áp dụng cho dữ liệu thử local. <Link to="/lien-he">Liên hệ về dữ liệu</Link>.</p>
    </section>
    <ResearchConsentPanel key={owner?.ownerId ?? 'guest'} workspace={workspace} />
    <section className="panel">
      <h2>Xuất dữ liệu của tôi</h2>
      <p>{owner ? 'Bản xuất gồm dữ liệu tài khoản từ máy chủ và dữ liệu trên trình duyệt này.' : 'Bản xuất gồm dữ liệu khách trên trình duyệt này.'}
        {' '}ZIP kèm ảnh bạn có quyền xuất.</p>
      <div className="actions">{[false, true].map((zip) =>
        <button type="button" disabled={busy || !workspace.ready || account.cleanupNeeded || deletion === 'requested'}
          key={String(zip)} onClick={() => void perform(() => exportAccount(owner, account, zip),
            'Đã tạo bản xuất.', 'Chưa tạo được bản xuất. Kiểm tra kết nối và thử lại.')}>{zip ? 'Tải ZIP' : 'Tải JSON'}</button>)}</div>
    </section>
    <section className="panel">
      <h2>Yêu cầu xóa tài khoản</h2>
      {account.cleanupNeeded ? <div className="fields">
        <p>Máy chủ đã nhận yêu cầu xóa. Chưa dọn xong dữ liệu tài khoản trên trình duyệt này.</p>
        <button disabled={busy} onClick={() => void perform(account.retryDeletionCleanup,
          'Đã dọn dữ liệu tài khoản trên trình duyệt này.', 'Chưa dọn được dữ liệu trên trình duyệt này.')}>Thử dọn lại</button>
      </div> : !owner ? <p><Link to="/ca-nhan">Đăng nhập tài khoản</Link> để kiểm tra quyền yêu cầu xóa.</p>
        : deletion === 'requested' ? <button disabled={busy} onClick={() => void perform(() => account.confirmDeletion(),
          'Đã nhận yêu cầu xóa và kết thúc phiên trên trình duyệt này.', 'Chưa đọc được kết quả xóa. Hãy thử lại.')}>Hoàn tất trên trình duyệt này</button>
          : deletion === 'eligible' ? <>
            <p>Thử với tài khoản giả được cấp quyền. Máy chủ thu hồi tất cả phiên ngay khi nhận yêu cầu và dọn dữ liệu theo chu kỳ lưu giữ thử nghiệm.</p>
            <form className="fields" onSubmit={(event) => {
              event.preventDefault()
              const form = event.currentTarget
              const password = String(new FormData(form).get('password'))
              form.reset()
              void perform(() => account.confirmDeletion(password),
                'Đã nhận yêu cầu xóa và kết thúc phiên trên trình duyệt này.',
                'Chưa xác nhận được yêu cầu xóa. Kiểm tra mật khẩu hoặc kết nối rồi thử lại.')
            }}>
              <label className="field">Nhập lại mật khẩu<input type="password" name="password" autoComplete="current-password" maxLength={1024} required /></label>
              <label className="check"><input type="checkbox" required />Tôi xác nhận xóa tài khoản và dữ liệu học</label>
              <button disabled={busy || account.pending}>Gửi yêu cầu xóa</button>
            </form>
          </> : <p>{deletion === 'unavailable' ? 'Tính năng xóa tự động hiện chỉ mở cho tài khoản thử đủ điều kiện.' : 'Đang kiểm tra quyền yêu cầu xóa…'}</p>}
    </section>
    <p role="status">{busy ? 'Đang xử lý…' : status || (account.deletionConfirmed && !account.cleanupNeeded
      ? 'Đã nhận yêu cầu xóa và kết thúc phiên trên trình duyệt này.' : '')}</p>
  </>
}
