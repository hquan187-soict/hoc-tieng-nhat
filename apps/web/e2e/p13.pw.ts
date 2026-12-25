import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { connectFixture, openSection, ownerId, publishFixture } from './local-fixture'

test('JLPT mini gives immediate feedback and full and skill defer feedback until completion', async ({ page }, info) => {
  await page.goto('/')
  await page.getByRole('navigation').getByRole('link', { name: 'Luyện đề' }).click()
  await expect(page.getByText('không quy đổi thành điểm JLPT chính thức', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: 'Bắt đầu' }).click()
  await page.getByRole('radio', { name: 'えき' }).check()
  await page.getByRole('button', { name: 'Kiểm tra' }).click()
  await expect(page.getByText('Đúng. 駅', { exact: false })).toBeVisible()
  for (let i = 0; i < 3; i++) {
    await page.getByRole('button', { name: 'Câu tiếp theo' }).click()
    await page.getByRole('button', { name: 'Bỏ qua câu' }).click()
  }
  await page.getByRole('button', { name: 'Xem kết quả' }).click()
  await expect(page.getByText('1/4 câu đúng')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Gợi ý ôn tiếp' })).toBeVisible()
  await page.getByRole('button', { name: 'Chọn đề khác' }).click()

  await page.getByRole('group', { name: 'Cấp độ' }).getByRole('button', { name: 'N3' }).click()
  await page.getByLabel('Chế độ').selectOption('full')
  await page.getByRole('button', { name: 'Bắt đầu' }).click()
  for (const [i, section] of ['Từ vựng', 'Từ vựng', 'Ngữ pháp và đọc hiểu', 'Ngữ pháp và đọc hiểu', 'Ngữ pháp và đọc hiểu', 'Nghe hiểu'].entries()) {
    await expect(page.getByRole('heading', { name: section + ' · Câu ' + (i + 1) + '/6' })).toBeVisible()
    await expect(page.getByText('Đáp án đúng', { exact: false })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /gợi ý/i })).toHaveCount(0)
    await page.getByRole('button', { name: 'Bỏ qua câu' }).click()
  }
  await expect(page.getByText('0/6 câu đúng')).toBeVisible()
  await page.screenshot({ path: info.outputPath('jlpt-result.png'), fullPage: true })
  await page.getByRole('button', { name: 'Chọn đề khác' }).click()
  await page.getByRole('group', { name: 'Cấp độ' }).getByRole('button', { name: 'N4' }).click()
  await page.getByLabel('Chế độ').selectOption('skill')
  await page.getByRole('combobox', { name: 'Kỹ năng', exact: true }).selectOption('grammar')
  await page.getByRole('button', { name: 'Bắt đầu' }).click()
  await expect(page.getByRole('heading', { name: 'Ngữ pháp và đọc hiểu · Câu 1/2' })).toBeVisible()
  await page.getByRole('radio', { name: 'ように' }).check()
  await page.getByRole('button', { name: 'Lưu và tiếp tục' }).click()
  await expect(page.getByText('Đáp án đúng', { exact: false })).toHaveCount(0)
  await page.getByRole('radio', { name: 'して', exact: true }).check()
  await page.getByRole('button', { name: 'Nộp bài' }).click()
  await expect(page.getByText('2/2 câu đúng')).toBeVisible()
  await openSection(page, 'Thống kê')
  await page.getByRole('button', { name: 'Xem chi tiết' }).click()
  await expect(page.getByText('JLPT N4 · Theo kỹ năng')).toBeVisible()
})

const cors = { 'Access-Control-Allow-Origin': 'http://127.0.0.1:5197',
  'Access-Control-Allow-Headers': 'authorization,content-type', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' }
async function communityFixture(page: Page) {
  let mode = 'quota'
  let submitted = 0
  let locked = false
  await page.route('http://127.0.0.1:8787/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
    const reply = (json: unknown, status = 200) => route.fulfill({ json, status, headers: cors })
    const auth = route.request().headers().authorization !== undefined
    if (path === '/api/v1/community/status') return reply({ service: 'operational', registration: mode })
    if (path === '/api/v1/community/feedback') {
      const body = route.request().postDataJSON()
      if (body.kind === 'content' && !auth) return reply({}, 401)
      return ++submitted > 2 ? reply({}, 429) : reply({ received: true }, 201)
    }
    if (path === '/api/v1/admin') return auth ? reply({ status: 'ok' }) : reply({}, 401)
    if (path === '/api/v1/auth/login') return reply({ ownerId, accessToken: 'fixture-admin', access: 'admin' })
    if (path === '/api/v1/admin/ops') return auth ? reply({
      cap: 3, learners: 1, fixture: true, enabled: true, status: { service: 'operational', registration: mode },
      meters: [{ metric: 'worker_requests', used: 95, limit: 100, threshold: 95 }],
      users: [{ id: '13000000-0000-4000-8000-000000000002', email: 'learner@example.invalid', locked }],
      feedback: [{ id: 'a', kind: 'contact', message: 'Hello fixture' }],
    }) : reply({}, 401)
    if (path === '/api/v1/admin/ops/lock') { locked = route.request().postDataJSON().locked; return reply(true) }
    if (path === '/api/v1/admin/ops/settings') { mode = 'closed'; return reply(true) }
    return route.fallback()
  })
}

test('mobile guest keeps access at quota, sends feedback with bounded retries, and admin can lock and unlock', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await connectFixture(page)
  await communityFixture(page)
  await page.goto('/trang-thai')
  await expect(page.getByText('Đăng ký tạm đóng do đã chạm ngưỡng hạn mức.')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Nhật ký thay đổi' })).toBeVisible()
  await page.getByRole('link', { name: 'Luyện đề mẫu với tư cách khách' }).click()
  await expect(page.getByRole('heading', { name: 'Luyện đề JLPT' })).toBeVisible()
  await page.goto('/dang-ky')
  await expect(page.getByRole('button', { name: 'Kích hoạt tài khoản' })).toHaveCount(0)
  await page.goto('/lien-he')
  for (let i = 0; i < 3; i++) {
    await page.getByLabel('Nội dung').fill('Hello fixture')
    await page.getByRole('button', { name: 'Gửi' }).click()
    await expect(page.getByRole('status')).toHaveText(i === 2 ? /quá nhiều yêu cầu/ : 'Đã nhận.')
  }
  await page.goto('/ca-nhan')
  await login(page)
  await page.getByRole('link', { name: 'Quản trị' }).click()
  await page.getByRole('button', { name: 'Kiểm tra quyền truy cập' }).click()
  await page.getByLabel('Tìm tài khoản theo email').fill('learner')
  await page.getByRole('button', { name: 'Tải vận hành' }).click()
  await expect(page.getByText('Yêu cầu Worker · 95/100 · Ngưỡng 95%')).toBeVisible()
  await expect(page.getByText('Hello fixture')).toBeVisible()
  await page.getByRole('button', { name: 'Khóa learner@example.invalid', exact: true }).click()
  await expect(page.getByText('learner@example.invalid · Đã khóa')).toBeVisible()
  await page.getByRole('button', { name: 'Mở khóa learner@example.invalid' }).click()
  await expect(page.getByText('learner@example.invalid · Đang hoạt động')).toBeVisible()
  await page.getByLabel('Nhận lời mời local').uncheck()
  await page.getByRole('button', { name: 'Lưu cài đặt local' }).click()
  await expect(page.getByText('1/3 tài khoản người học · Đóng')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await page.screenshot({ path: info.outputPath('ops-mobile.png'), fullPage: true })
})

async function login(page: Page) {
  await page.getByLabel('Email', { exact: true }).fill('learner@example.invalid')
  await page.getByLabel('Mật khẩu', { exact: true }).fill('synthetic-input')
  await page.getByRole('button', { name: 'Đăng nhập' }).click()
  await expect(page.getByText('Đã đăng nhập.')).toBeVisible()
}

test('account rights exports scoped data, withdraws consent and clears this browser on accepted deletion', async ({ page }) => {
  publishFixture()
  await connectFixture(page)
  let requests = 0
  await page.route('http://127.0.0.1:8787/api/v1/auth/{delete,export}', async (route) => {
    const request = route.request()
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
    const reply = (json: unknown, status = 200) => route.fulfill({ json, status, headers: cors })
    if (request.url().endsWith('/export')) return reply({ account: { id: ownerId }, notebook: [] })
    if (request.method() === 'GET') return reply({ eligible: true, requested: false })
    requests++
    return request.postDataJSON().password === 'synthetic-input' ? reply({ requested: true }, 202) : reply({}, 401)
  })
  await page.goto('/kham-pha/p04-fixture-vocab')
  await expect(page.getByText('Đăng nhập để tải học liệu.')).toBeVisible()
  await expect(page.getByText('Mèo tưởng tượng', { exact: true })).toHaveCount(0)
  await page.goto('/lien-he?muc=p06-fixture-vocab&ban=3')
  await expect(page.getByText('để báo lỗi học liệu.')).toBeVisible()
  await page.goto('/ca-nhan')
  await login(page)
  await page.getByRole('link', { name: 'Quyền dữ liệu' }).click()
  await page.getByRole('button', { name: 'Đồng ý tham gia' }).click()
  await expect(page.getByText('Đã đồng ý tham gia.')).toBeVisible()
  await page.getByRole('button', { name: 'Rút đồng ý' }).click()
  await expect(page.getByText('Chưa tham gia.')).toBeVisible()
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Tải JSON' }).click()])
  const saved = JSON.parse(await readFile((await download.path())!, 'utf8'))
  expect(saved.server.account.id).toBe(ownerId)
  expect(saved.browser.researchConsent.granted).toBe(false)
  expect(JSON.stringify(saved)).not.toContain('accessToken')
  const [zip] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Tải ZIP' }).click()])
  expect((await readFile((await zip.path())!)).subarray(0, 2).toString()).toBe('PK')
  await page.getByLabel('Nhập lại mật khẩu').fill('wrong-fixture-value')
  await page.getByLabel('Tôi xác nhận xóa tài khoản và dữ liệu học').check()
  await page.getByRole('button', { name: 'Gửi yêu cầu xóa' }).click()
  await expect(page.getByText('Chưa xác nhận được yêu cầu xóa.', { exact: false })).toBeVisible()
  await page.getByLabel('Nhập lại mật khẩu').fill('synthetic-input')
  await page.getByLabel('Tôi xác nhận xóa tài khoản và dữ liệu học').check()
  await page.getByRole('button', { name: 'Gửi yêu cầu xóa' }).click()
  await expect(page.getByText('Đã nhận yêu cầu xóa và kết thúc phiên trên trình duyệt này.')).toBeVisible()
  expect(requests).toBe(2)
  expect(await page.evaluate(async (id) => {
    function read(database: string, store: string) {
      return new Promise<unknown>((resolve, reject) => {
        const open = indexedDB.open(database)
        open.onerror = reject
        open.onsuccess = () => {
          const request = open.result.transaction(store).objectStore(store).get(id)
          request.onsuccess = () => { open.result.close(); resolve(request.result) }
          request.onerror = reject
        }
      })
    }
    return await Promise.all([read('htn-web-workspace','profiles'), read('htn-review-sync','accounts')])
  }, ownerId)).toEqual([null, null])
  await page.goto('/ca-nhan')
  await expect(page.getByText('Bạn đang dùng chế độ khách.', { exact: false })).toBeVisible()
})

test('pending MFA cannot open the account workspace', async ({ page }) => {
  await page.route('http://127.0.0.1:8787/api/v1/**', route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
    return route.fulfill({ headers: cors, json: { ownerId, accessToken: 'fixture', access: 'needs_mfa' } })
  })
  await page.goto('/ca-nhan')
  await page.getByLabel('Email', { exact: true }).fill('admin@example.invalid')
  await page.getByLabel('Mật khẩu', { exact: true }).fill('synthetic-input')
  await page.getByRole('button', { name: 'Đăng nhập' }).click()
  await expect(page.getByText('Xác thực quản trị')).toBeVisible()
  await expect(page.locator('#workspace-navigation')).toHaveCount(0)
})
