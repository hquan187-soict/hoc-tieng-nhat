import { expect, test } from '@playwright/test'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import { connectFixture, publishFixture } from './local-fixture'
import type { Page } from '@playwright/test'
import { BlobReader, ZipReader, Uint8ArrayWriter } from '@zip.js/zip.js'

const fixture = (name: string) => resolve('../../spikes/sp-11/fixtures', 'sp11-' + name + '.apkg')
const evidence = resolve('../../build/p12/evidence')

test('learner notebook stores nested Markdown, exports and confirms a proposed card', async ({ page }) => {
  await page.goto('/ghi-chu')
  await page.getByLabel('Tên thư mục').fill('N5 giả')
  await page.getByRole('button', { name: 'Tạo thư mục' }).click()
  await page.getByLabel('Trong thư mục').selectOption({ label: 'N5 giả' })
  await page.getByLabel('Tên thư mục').fill('Từ vựng')
  await page.getByRole('button', { name: 'Tạo thư mục' }).click()
  await page.getByLabel('Trong thư mục').selectOption({ label: 'N5 giả / Từ vựng' })
  await page.getByLabel('Tiêu đề').fill('猫')
  const external: string[] = []
  page.on('request', (request) => { if (new URL(request.url()).hostname === 'example.invalid') external.push(request.url()) })
  const editor = page.getByLabel('Nội dung Markdown')
  await editor.fill('**Mèo**\n\n[Tham khảo](https://example.invalid/)\n\n![Ảnh ngoài](https://example.invalid/no.png)')
  await page.getByRole('button', { name: 'Lưu ghi chú' }).click()
  await page.getByRole('heading', { name: 'Chỉnh sửa ghi chú' }).waitFor()
  await editor.fill('**Con mèo**\n\n[Tham khảo](https://example.invalid/)\n\n![Ảnh ngoài](https://example.invalid/no.png)')
  await page.getByRole('button', { name: 'Lưu ghi chú' }).click()
  await page.getByText('Lịch sử (1)').waitFor()
  const zip = new ZipReader(new BlobReader(new Blob([await readFile(fixture('without-scheduling'))])))
  const image = (await zip.getEntries()).find((entry) => !entry.directory && entry.filename === '0')
  if (!image || image.directory) throw new Error('Missing fixture PNG')
  const png = Buffer.from(await image.getData(new Uint8ArrayWriter()))
  await zip.close()
  const attach = page.getByLabel('Ảnh PNG trên máy')
  await page.getByLabel('Tôi có quyền cho ảnh này vào tệp xuất').check()
  await attach.setInputFiles({ name: 'approved.png', mimeType: 'image/png', buffer: png })
  await expect(editor).toHaveValue(/note-image:/)
  await page.getByRole('button', { name: 'Lưu ghi chú' }).click()
  await expect(page.getByText('Lịch sử (2)')).toBeVisible()
  await page.getByLabel('Tôi có quyền cho ảnh này vào tệp xuất').uncheck()
  await attach.setInputFiles({ name: 'restricted.png', mimeType: 'image/png', buffer: png })
  await expect(editor).toHaveValue(/note-image:[\s\S]*note-image:/)
  await page.getByRole('button', { name: 'Lưu ghi chú' }).click()
  await expect(page.getByText('Lịch sử (3)')).toBeVisible()
  await page.getByRole('button', { name: 'Xem trước' }).click()
  await expect(page.locator('.note-preview:visible img')).toHaveCount(2)

  await expect(page.locator('.note-preview:visible strong')).toHaveText('Con mèo')
  await expect(page.getByRole('link', { name: 'Tham khảo' })).toHaveAttribute('rel', 'noreferrer noopener')
  await expect(page.locator('.note-preview:visible').getByText('[Ảnh không có trên máy: Ảnh ngoài]')).toBeVisible()
  expect(external).toEqual([])
  await page.getByRole('button', { name: 'Đề xuất thẻ' }).click()
  await page.getByRole('button', { name: 'Hủy đề xuất' }).click()
  await page.getByRole('link', { name: 'Bộ thẻ', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Ôn bộ này' })).toHaveCount(0)
  await page.getByRole('link', { name: 'Ghi chú', exact: true }).click()
  await page.getByLabel('Trong thư mục').selectOption({ label: 'N5 giả / Từ vựng' })
  await page.getByRole('button', { name: '猫' }).click()
  await page.getByRole('button', { name: 'Đề xuất thẻ' }).click()
  await page.getByRole('button', { name: 'Xác nhận tạo thẻ' }).click()
  await expect(page.getByText('Đã tạo thẻ trong bộ cá nhân.')).toBeVisible()
  await mkdir(evidence, { recursive: true })
  await page.screenshot({ path: evidence + '/notebook.png' })
  for (const [button, name] of [['Xuất JSON', 'ghi-chu.json'], ['Xuất ZIP', 'ghi-chu.zip']]) {
    const item = page.waitForEvent('download')
    await page.getByRole('button', { name: button }).click()
    const download = await item
    expect(download.suggestedFilename()).toBe(name)
    await download.saveAs(evidence + '/' + name)
  }
  const exportZip = new ZipReader(new BlobReader(new Blob([await readFile(evidence + '/ghi-chu.zip')])))
  const names = (await exportZip.getEntries()).map((entry) => entry.filename)
  expect(names.filter((name) => name.startsWith('media/'))).toHaveLength(1)
  expect(JSON.parse(await readFile(evidence + '/ghi-chu.json', 'utf8')).media).toHaveLength(1)
  await exportZip.close()
  await page.getByRole('link', { name: 'Bộ thẻ', exact: true }).click()
  await expect(page.getByText('1 ghi mục · 1 thẻ · 0 ảnh')).toBeVisible()
})

test('synthetic Legacy 2 import, assisted and independent review, reimport and export', async ({ page }) => {
  await page.goto('/bo-the')
  await page.getByLabel('Tên bộ mới').fill('SP-11 giả')
  await page.getByRole('button', { name: 'Tạo bộ' }).click()
  const input = page.getByLabel('Tệp APKG')
  await input.setInputFiles(fixture('with-scheduling'))
  const preview = page.getByRole('button', { name: 'Xem trước APKG' })
  await expect(preview).toBeDisabled()
  await page.getByLabel('Tôi có quyền dùng nội dung và ảnh trong gói này').check()
  await page.getByLabel('Tôi có quyền đưa ảnh này vào gói xuất').check()
  await preview.click()
  await expect(page.getByRole('button', { name: 'Xác nhận nhập' })).toBeVisible()
  await expect(page.getByRole('img', { name: 'sp11-original-checker.png' })).toHaveAttribute('src', /^blob:/)
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (data, key) {
      IDBObjectStore.prototype.put = put
      const request = put.call(this, data, key)
      this.transaction.abort()
      return request
    }
  })
  await page.getByRole('button', { name: 'Xác nhận nhập' }).click()
  await expect(page.getByText('Chưa lưu được dữ liệu workspace trên máy.')).toBeVisible()
  await expect(page.getByText('0 ghi mục · 0 thẻ · 0 ảnh')).toBeVisible()
  await page.getByRole('button', { name: 'Xác nhận nhập' }).click()
  await expect(page.getByText('2 ghi mục · 3 thẻ · 1 ảnh')).toBeVisible()
  await page.getByRole('button', { name: 'Ôn bộ này' }).click()
  await page.getByRole('button', { name: 'Xem đáp án' }).click()
  await expect(page.getByText('Đã xem đáp án. Lượt được hỗ trợ không đổi lịch FSRS.')).toBeVisible()
  await expect(page.getByText('1 lượt được hỗ trợ')).toBeVisible()
  await page.getByRole('button', { name: 'Thẻ tiếp theo' }).click()
  const prompt = await page.getByRole('region', { name: 'Ôn thẻ cá nhân' }).locator('.deck-field').innerText()
  const answers: Record<string, string> = {
    '朝の光（あさのひかり）': 'Ánh sáng buổi sáng', 'Ánh sáng buổi sáng': '朝の光（あさのひかり）', '雲（くも）': 'Đám mây',
  }
  await page.getByLabel('Tự nhập câu trả lời').fill(answers[prompt.trim()])
  await page.getByRole('button', { name: 'Kiểm tra câu trả lời' }).click()
  await expect(page.getByText('Nhớ đúng độc lập.')).toBeVisible()
  await page.getByRole('button', { name: 'Kết thúc ôn' }).click()
  await page.getByText('Danh sách thẻ và lịch ôn').click()
  const due = page.getByText('Đến hạn', { exact: false })
  await expect(due).toHaveCount(1)
  const dueText = await due.innerText()
  await input.setInputFiles(fixture('without-scheduling'))
  await preview.click()
  await page.getByRole('button', { name: 'Xác nhận nhập' }).click()
  await expect(page.getByText('Đã nhập 0 ghi mục mới.')).toBeVisible()
  await expect(due).toHaveText(dueText)
  await mkdir(evidence, { recursive: true })
  await page.screenshot({ path: evidence + '/deck.png' })
  const item = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Xuất APKG' }).click()
  const download = await item
  expect(download.suggestedFilename()).toBe('bo-the-ca-nhan.apkg')
  await download.saveAs(evidence + '/roundtrip.apkg')
  await input.setInputFiles(evidence + '/roundtrip.apkg')
  await preview.click()
  await page.getByRole('button', { name: 'Xác nhận nhập' }).click()
  await expect(page.getByText('Đã nhập 0 ghi mục mới.')).toBeVisible()
  await expect(due).toHaveText(dueText)
  await page.getByRole('link', { name: 'Thống kê', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Báo cáo tuần' })).toContainText('1 / 2 lượt gọi nhớ')
  await page.getByRole('button', { name: 'Xem chi tiết' }).click()
  await expect(page.getByText('Kết quả đề luyện theo kỹ năng')).toBeVisible()
  await expect(page.getByText('Được hỗ trợ', { exact: false }).last()).toBeVisible()
  await mkdir(evidence, { recursive: true })
  await page.screenshot({ path: evidence + '/evaluation.png' })
})

test('media without export rights cannot be exported', async ({ page }) => {
  await page.goto('/bo-the')
  await page.getByLabel('Tên bộ mới').fill('Ảnh chỉ dùng cá nhân')
  await page.getByRole('button', { name: 'Tạo bộ' }).click()
  await page.getByLabel('Tệp APKG').setInputFiles(fixture('without-scheduling'))
  await page.getByLabel('Tôi có quyền dùng nội dung và ảnh trong gói này').check()
  await page.getByRole('button', { name: 'Xem trước APKG' }).click()
  await page.getByRole('button', { name: 'Xác nhận nhập' }).click()
  await page.getByRole('button', { name: 'Xuất APKG' }).click()
  await expect(page.getByText('Có ảnh chưa được phép xuất. APKG chưa được tạo.')).toBeVisible()
})

test('research consent defaults off, survives reload and can be withdrawn without upload', async ({ page }) => {
  const traffic: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST' || new URL(request.url()).hostname !== '127.0.0.1') traffic.push(request.url())
  })
  await page.goto('/thong-ke')
  await expect(page.getByText('Chưa tham gia.')).toBeVisible()
  await page.getByRole('button', { name: 'Đồng ý tham gia' }).click()
  await expect(page.getByText('Đã đồng ý tham gia.')).toBeVisible()
  await page.reload()
  await expect(page.getByText('Đã đồng ý tham gia.')).toBeVisible()
  await page.getByRole('button', { name: 'Rút đồng ý' }).click()
  await expect(page.getByText('Chưa tham gia.')).toBeVisible()
  await page.reload()
  await expect(page.getByText('Chưa tham gia.')).toBeVisible()
  expect(traffic).toEqual([])
})

test('two offline browsers converge after disjoint edits, preserve conflicts, and honor deletion', async ({ browser }) => {
  test.skip(!process.env.HTN_E2E_DB_CONTAINER, 'Needs disposable Supabase from pnpm verify.')
  publishFixture()
  const a = await browser.newContext()
  const b = await browser.newContext()
  const title = 'Notebook giả P12 ' + Date.now()
  const synced = (page: Page) => expect(page.getByText('Ghi chú đã đồng bộ.')).toBeVisible()
  const content = (page: Page) => page.getByLabel('Nội dung Markdown')
  const choose = (page: Page) => page.getByRole('button', { name: title, exact: true }).click()
  const save = (page: Page) => page.getByRole('button', { name: 'Lưu ghi chú' }).click()
  async function signIn(page: Page) {
    await connectFixture(page)
    await page.goto('/ca-nhan')
    await page.getByLabel('Email').fill('p12@fixture.example.invalid')
    await page.getByLabel('Mật khẩu', { exact: true }).fill('fixture-only')
    await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
    await expect(page.getByText('Đã đăng nhập.')).toBeVisible()
    await page.getByRole('link', { name: 'Ghi chú', exact: true }).click()
    await synced(page)
  }
  async function pull(page: Page, expected: string) {
    await page.getByRole('button', { name: 'Đồng bộ ghi chú' }).click()
    await synced(page)
    await expect(content(page)).toHaveValue(expected)
  }
  try {
    const left = await a.newPage()
    const right = await b.newPage()
    await signIn(left)
    await left.getByLabel('Tiêu đề').fill(title)
    await content(left).fill('mây\nsáng')
    await save(left)
    await expect(left.getByRole('heading', { name: 'Chỉnh sửa ghi chú' })).toBeVisible()
    await synced(left)
    await signIn(right)
    await choose(right)

    await a.setOffline(true)
    await b.setOffline(true)
    await content(left).fill('đám mây\nsáng')
    await save(left)
    await expect(left.getByText('Lịch sử (1)')).toBeVisible()
    await content(right).fill('mây\nbuổi sáng')
    await save(right)
    await expect(right.getByText('Lịch sử (1)')).toBeVisible()
    await b.setOffline(false)
    await synced(right)
    await a.setOffline(false)
    await synced(left)
    await pull(right, 'đám mây\nbuổi sáng')
    await expect(content(left)).toHaveValue('đám mây\nbuổi sáng')

    await a.setOffline(true)
    await b.setOffline(true)
    await content(left).fill('trời\nbuổi sáng')
    await save(left)
    await content(right).fill('đêm\nbuổi sáng')
    await save(right)
    await a.setOffline(false)
    await synced(left)
    await b.setOffline(false)
    await synced(right)
    await pull(left, 'trời\nbuổi sáng')
    await expect(left.getByRole('button', { name: title + ' · Bản xung đột' })).toHaveCount(1)
    await right.getByRole('button', { name: title + ' · Bản xung đột' }).click()
    await expect(content(right)).toHaveValue('đêm\nbuổi sáng')

    await choose(right)
    await b.setOffline(true)
    await content(right).fill('Bản stale khi offline')
    await save(right)
    await left.getByRole('button', { name: 'Xóa ghi chú' }).click()
    await left.getByRole('button', { name: 'Xác nhận xóa' }).click()
    await expect(left.getByRole('button', { name: title, exact: true })).toHaveCount(0)
    await synced(left)
    await b.setOffline(false)
    await synced(right)
    await expect(right.getByRole('button', { name: title, exact: true })).toHaveCount(0)
    await expect(right.getByRole('button', { name: title + ' · Bản xung đột' })).toHaveCount(1)
  } finally { await a.close(); await b.close() }
})

test('APKG rejects unsupported formats, templates, unsafe media and size before any write', async ({ page }) => {
  await page.goto('/bo-the')
  await page.getByLabel('Tên bộ mới').fill('Bộ trống P12')
  await page.getByRole('button', { name: 'Tạo bộ' }).click()
  await page.getByLabel('Tôi có quyền dùng nội dung và ảnh trong gói này').check()
  const requests: string[] = []
  page.on('request', (request) => { if (new URL(request.url()).hostname === 'example.invalid') requests.push(request.url()) })
  const cases = [
    ['version', 'Chỉ hỗ trợ APKG Legacy 2.'],
    ['template', 'Chỉ hỗ trợ đúng mẫu Basic và Basic reversed.'],
    ['field', 'HTML hoặc ảnh không được hỗ trợ.'],
    ['entry', 'APKG có mục ZIP không hợp lệ.'],
    ['member', 'APKG vượt giới hạn giải nén.'],
    ['archive', 'APKG vượt giới hạn 16 MiB.'],
  ]
  for (const [kind, message] of cases) {
    const data = kind === 'archive' ? Buffer.alloc(16 * 1024 * 1024 + 1) : execFileSync('python3', ['-c', `
import io, json, sqlite3, sys, zipfile
file, kind = sys.argv[1:]
with zipfile.ZipFile(file) as source:
    members = {name: source.read(name) for name in source.namelist()}
if kind in ('template', 'field'):
    db = sqlite3.connect(':memory:')
    db.deserialize(members['collection.anki21'])
    if kind == 'template':
        models = json.loads(db.execute('SELECT models FROM col').fetchone()[0])
        next(iter(models.values()))['name'] = 'Cloze'
        db.execute('UPDATE col SET models=?', (json.dumps(models),))
    else:
        db.execute('UPDATE notes SET flds=? WHERE id=(SELECT min(id) FROM notes)', ('雨' + chr(31) + '<img src="https://example.invalid/mock.png">',))
    db.commit()
    members['collection.anki21'] = db.serialize()
elif kind == 'version':
    members['meta'] = bytes([8, 3])
elif kind == 'entry':
    members['../ignored.txt'] = b'inert test data'
elif kind == 'member':
    members['0'] = bytes(512 * 1024 + 1)
result = io.BytesIO()
with zipfile.ZipFile(result, 'w', zipfile.ZIP_DEFLATED) as package:
    for name, value in members.items():
        package.writestr(name, value)
sys.stdout.buffer.write(result.getvalue())
`, fixture('without-scheduling'), kind], { maxBuffer: 1024 * 1024 })
    await page.getByLabel('Tệp APKG').setInputFiles({ name: kind + '.apkg', mimeType: 'application/zip', buffer: data })
    await page.getByRole('button', { name: 'Xem trước APKG' }).click()
    await expect(page.getByText(message, { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Xác nhận nhập' })).toHaveCount(0)
    await expect(page.getByText('0 ghi mục · 0 thẻ · 0 ảnh')).toBeVisible()
  }
  expect(requests).toEqual([])
})
