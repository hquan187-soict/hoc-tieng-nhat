import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chromium, expect } from '@playwright/test'
import { createServer } from 'vite'
import { makeWorkerFixtureRelease } from '../local-preview/p14-release-fixture.ts'
import appConfig from '../vite.config.ts'

const worker = new URL(process.argv[2])
assert.equal(worker.hostname, '127.0.0.1')
assert.equal(worker.protocol, 'http:')
const v2 = '/api/v1/content-v2'
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
async function request(path, body, status = 200, bearer = 'fixture-admin') {
  const response = await fetch(new URL(path, worker), { redirect: 'error',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bearer}` },
    ...(body && { method: 'POST', body: JSON.stringify(body) }),
  })
  const value = await response.json()
  assert.equal(response.status, status, `${body?.action ?? path}: ${JSON.stringify(value)}`)
  return value
}
const admin = (body, status, bearer) => request('/api/v1/admin/content-v2', body, status, bearer)
const read = (version) => request(v2 + (version ? '/' + version : ''))
const v1 = await request('/api/v1/content')
assert.equal(v1.schemaVersion, 1)
await admin({ action: 'inspect' }, 403, 'fixture-owner')
await admin({ action: 'inspect' }, 403, 'fixture-aal1')
const initial = await admin({ action: 'inspect' })
assert.equal(initial.active, null)
const first = makeWorkerFixtureRelease(1)
const next = makeWorkerFixtureRelease(3)
async function stage(bundle) {
  for (const blob of bundle.blobs) assert.equal((await admin(blob)).sha256, blob.sha256)
}

const privateBlob = JSON.parse(first.blobs[0].body)
privateBlob.entries[0].visibility = 'private'
const privateBody = JSON.stringify(privateBlob)
assert.equal((await admin({ action: 'stage-pack', body: privateBody, sha256: hash(privateBody) }, 400)).code, 'INVALID_ENTRIES')
await stage(first)
const dry = await admin({ action: 'preview', manifest: first.manifest })
assert.deepEqual(await admin({ action: 'preview', manifest: first.manifest }), dry)
assert.equal(dry.entries, 201)
assert.equal(dry.packs, 2)
assert.deepEqual(await admin({ action: 'inspect' }), initial)
assert.equal((await admin({ action: 'approve', draftId: dry.draftId }, 409)).code, 'DRAFT_CONFLICT')
assert.equal((await admin({ action: 'import', manifest: first.manifest, draftId: 'bad' }, 409)).code, 'DRAFT_CONFLICT')
assert.equal((await admin({ action: 'import', manifest: first.manifest, draftId: dry.draftId })).draftId, dry.draftId)
assert.equal((await admin({ action: 'publish', draftId: dry.draftId }, 409)).code, 'REVIEW_REQUIRED')
await admin({ action: 'approve', draftId: dry.draftId })
const r1 = await admin({ action: 'publish', draftId: dry.draftId })
assert.deepEqual(await admin({ action: 'publish', draftId: dry.draftId }), r1)
const old = await read(1)
assert.equal(old.sha256, hash(old.manifestPayload))
for (const ref of first.manifest.packs) {
  const pack = await request(`${v2}/1/pack/${ref.id}`)
  assert.equal(pack.sha256, hash(pack.body))
  assert.equal(pack.bytes, Buffer.byteLength(pack.body))
}
for (const ref of first.manifest.tracks) {
  const response = await fetch(new URL(`${v2}/1/audio/${ref.id}`, worker), { headers: { Authorization: 'Bearer fixture-admin' } })
  assert.equal(response.status, 200)
  assert.equal(ref.sha256, hash(Buffer.from(await response.arrayBuffer())))
}
const missing = await admin({ action: 'preview', manifest: next.manifest }, 400)
assert.equal(missing.code, 'INVALID_MANIFEST')
await stage(next)
const malformed = structuredClone(next.manifest)
malformed.sets[0].items[0].prompt = { text: 'Not a renderable prompt' }
for (const bad of [
  { ...next.manifest, tracks: [] },
  { ...next.manifest, packs: [next.manifest.packs[0], { ...next.manifest.packs[0], id: 'duplicate-pack' }] },
  { ...next.manifest, packs: [{ ...next.manifest.packs[0], bytes: 1 }, next.manifest.packs[1]] },
  malformed,
]) assert.equal((await admin({ action: 'preview', manifest: bad }, 400)).code, 'INVALID_MANIFEST')
assert.deepEqual(await read(), old)
const proposal = await admin({ action: 'preview', manifest: next.manifest })
console.log('PASS: admin+AAL2 gate; 201 entries through two fixture packs; dry-run no draft; private, missing, bad or unapproved assets keep the active release.')

const vite = await createServer({ ...appConfig, configFile: false,
  server: { host: '127.0.0.1', port: 0, hmr: false, proxy: { [v2]: { target: worker.origin, headers: { Authorization: 'Bearer fixture-admin' } } } }, envDir: false,
  plugins: [...appConfig.plugins, {
    name: 'p14-test-cms-entry',
    resolveId(id) { if (id === '/__test-p14-admin.js') return '\0p14-test-cms-entry' },
    load(id) {
      if (id !== '\0p14-test-cms-entry') return
      return `import { createElement } from 'react';
        import { createRoot } from 'react-dom/client';
        import { ContentManifestAdmin } from '/src/ContentManifestAdmin.tsx';
        createRoot(document.getElementById('root')).render(createElement(ContentManifestAdmin,
          { owner: { ownerId: 'fixture', accessToken: 'fixture-admin', access: 'admin' } }));`
    },
    configureServer(server) {
      server.middlewares.use(async (request, response, nextMiddleware) => {
        if (request.url !== '/__test-p14-admin') return nextMiddleware()
        try {
          const html = await server.transformIndexHtml('/__test-p14-admin', `<!doctype html><html lang="vi"><head></head>
            <body><div id="root"></div><script type="module" src="/__test-p14-admin.js"></script></body></html>`)
          response.writeHead(200, { 'Content-Type': 'text/html' }).end(html)
        } catch (error) { nextMiddleware(error) }
      })
    },
  }],
})
try {
  await vite.listen()
  const address = vite.httpServer?.address()
  assert.ok(address && typeof address !== 'string')
  const origin = `http://127.0.0.1:${address.port}`
  const browser = await chromium.launch()
  try {
    const cms = await browser.newPage()
    cms.on('pageerror', (error) => console.error('CMS browser:', error.message))
    cms.on('console', (message) => { if (message.type() === 'error') console.error('CMS browser:', message.text()) })
    await cms.route('http://127.0.0.1:8787/api/v1/admin/content-v2', async (route) => {
      const headers = { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'authorization,content-type',
        'Access-Control-Allow-Methods': 'POST,OPTIONS', 'Content-Type': 'application/json' }
      const input = route.request()
      if (input.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
      const response = await fetch(new URL('/api/v1/admin/content-v2', worker), { method: 'POST', body: input.postData(),
        headers: { Authorization: input.headers().authorization, 'Content-Type': 'application/json' } })
      await route.fulfill({ status: response.status, body: await response.text(), headers })
    })
    await cms.goto(origin + '/__test-p14-admin')
    await cms.getByText('Phát hành học liệu v2', { exact: true }).click({ timeout: 7_000 })
    await cms.getByLabel('Tệp phát hành JSON').setInputFiles({ name: 'p14-fixture.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(next)) })
    await cms.getByRole('button', { name: 'Nạp học liệu và kiểm manifest' }).click()
    await expect(cms.getByText(proposal.draftId, { exact: true })).toBeVisible()
    await expect(cms.getByRole('button', { name: 'Kích hoạt bản v2' })).toHaveCount(0)
    await cms.getByRole('button', { name: 'Tạo bản nháp v2' }).click()
    await cms.getByRole('button', { name: 'Duyệt bản nháp v2' }).click()
    await expect(cms.getByRole('button', { name: 'Kích hoạt bản v2' })).toBeEnabled()

    const page = await browser.newPage()
    await page.route('**/*', (route) => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort())
    await page.goto(origin + '/local-preview/p14-release.html?worker')
    const active = page.getByRole('status').filter({ hasText: 'Bản đang dùng' })
    await expect(active).toHaveText('Bản đang dùng 1 · 2 pack')
    await page.getByLabel('Chế độ').selectOption('full')
    await page.getByRole('button', { name: 'Bắt đầu' }).click()
    await cms.getByRole('button', { name: 'Kích hoạt bản v2' }).click()
    await expect(cms.getByRole('status')).toHaveText('Đã kích hoạt bản v2.')
    const r3 = await admin({ action: 'inspect' })
    assert.equal(r3.active, 3)
    const refresh = page.getByRole('button', { name: 'Tải lại bản fixture' })
    await refresh.click()
    await expect(active).toHaveText('Bản đang dùng 3 · 2 pack')
    await expect(page.locator('[data-paper="p14-fixture-e08 · r1 · 1"]')).toBeVisible()
    async function answer(option, button = 'Lưu và tiếp tục') {
      await page.getByRole('radio', { name: option, exact: true }).check()
      await page.getByRole('button', { name: button, exact: true }).click()
    }
    await answer('Xanh')
    await answer('B')
    await answer('C')
    const audio = page.getByLabel('Bản thu câu nghe')
    await expect(audio).toHaveAttribute('src', `${v2}/1/audio/test-tone`)
    await audio.evaluate(async (element) => { await element.play(); element.pause() })
    await answer('A', 'Nộp bài')
    await expect(page.getByText('3/4 câu đúng', { exact: true })).toBeVisible()
    const correction = { action: 'correct', generation: r3.generation, oldVersion: r1.version, setId: 'p14-fixture-e08', questionId: 'recall' }
    assert.deepEqual(await admin(correction), { invalidated: true })
    assert.deepEqual(await admin(correction), { invalidated: false })
    await refresh.click()
    await expect(page.getByText('3/3 câu đúng', { exact: true })).toBeVisible()
    const history = page.getByRole('region', { name: 'Lịch sử fixture' })
    await expect(history.getByText('Ngữ pháp: 1/1 đúng độc lập')).toBeVisible()
    await expect(history.getByText('Từ vựng / gọi nhớ: 0/0 đúng độc lập')).toBeVisible()
    assert.equal((await admin({ action: 'rollback', generation: r3.generation - 1 }, 409)).code, 'RELEASE_CONFLICT')
    const rollback = await admin({ action: 'rollback', generation: r3.generation })
    assert.equal(rollback.version, r1.version)
    assert.equal((await read()).sha256, old.sha256)
    assert.deepEqual(await request('/api/v1/content'), v1)
    await page.reload()
    await expect(active).toHaveText('Bản đang dùng 1 · 2 pack')
    await page.getByRole('button', { name: 'Mở p14-fixture-e08 · r1 · Bản 1' }).click()
    const archived = page.getByRole('article', { name: 'Đề lưu trữ' })
    await expect(archived.getByText('P14 fixture · Từ vựng · Xanh')).toBeVisible()
    await expect(archived.getByText('Rubric fixture bản 1. · Đã đính chính, không tính điểm.')).toBeVisible()
    await expect(history.getByText('Ngữ pháp: 1/1 đúng độc lập')).toBeVisible()
    await expect(history.getByText('4 lượt đã ghi', { exact: false })).toBeVisible()
    assert.deepEqual(await page.evaluate(async () => (await indexedDB.databases()).map(({ name }) => name)), ['htn-web-workspace'])
    console.log('PASS: CMS browser stages, previews, creates and approves before local activation. E08 pins rubric/audio through release switch; rollback restores manifest, keeps v1 and archive; replay preserves original selection and control score.')
  } finally { await browser.close() }
} finally { await vite.close() }
