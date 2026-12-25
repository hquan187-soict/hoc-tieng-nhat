import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { DEFAULT_SCHEDULER_ID, readSnapshot } from '@htn/contracts'
import type { ReviewEvent } from '@htn/contracts'
import type { ContentEntry } from '@htn/content'
import type { MemoryProjection } from '@htn/fsrs'
import { replayMemory } from '@htn/fsrs'
import { connectCourse } from './course-fixture'
import { fixtureIssuer, openHistory, openSection } from './local-fixture'

const origin = 'http://127.0.0.1:8787'
const container = process.env.HTN_P09_WEB_DB ?? ''
const owner = process.env.HTN_P09_WEB_OWNER ?? ''
const other = process.env.HTN_P09_WEB_OTHER ?? ''
const token = process.env.HTN_P09_WEB_TOKEN ?? ''
const pushUrl = origin + '/api/v1/sync/push'

function sql(query: string) {
  if (!/^htn-p09-web-[a-f0-9]{10}$/.test(container) || ![owner, other].every((id) => /^[a-f0-9-]{36}$/.test(id))) {
    throw new Error('Expected the disposable P09 web fixture.')
  }
  return execFileSync('docker', ['exec', '-i', container, 'psql', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres'],
    { input: query, encoding: 'utf8', timeout: 8_000 }).trim()
}

function serverState(id = owner) {
  return JSON.parse(sql(`WITH journal AS (
    SELECT *, lag(cursor) OVER (ORDER BY position) AS previous FROM public.review_journal WHERE owner_id='${id}'
  ) SELECT jsonb_build_object(
    'events', (SELECT coalesce(jsonb_agg(body ORDER BY id), '[]') FROM public.review_event WHERE owner_id='${id}'),
    'cursor', (SELECT cursor FROM journal ORDER BY position DESC LIMIT 1),
    'rows', (SELECT count(*) FROM journal),
    'journal', (SELECT coalesce(jsonb_agg(jsonb_build_object('changeId', change_id, 'cursor', cursor,
      'previousCursor', previous, 'change', change) ORDER BY position), '[]') FROM journal));`)) as {
    events: ReviewEvent[]; cursor: string | null; rows: number; journal: unknown[]
  }
}

function appendConfigurations(count: number) {
  sql(`SET ROLE authenticated; SET request.jwt.claim.sub = '${owner}';
    SET request.jwt.claims = '{"iss":"${fixtureIssuer}","aud":"authenticated","sub":"${owner}","session_id":"90000000-0000-4000-8000-000000000004"}';
    SELECT public.htn_memory_configure(gen_random_uuid(), 0.92) FROM generate_series(1, ${count});`)
}

function browserState(page: Page, accountId = owner) {
  return page.evaluate((id) => new Promise<{ cursor: string | null; pending: { event: ReviewEvent }[]; journal: unknown[] }>((resolve, reject) => {
    const request = indexedDB.open('htn-review-sync')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const read = db.transaction('accounts').objectStore('accounts').get(id)
      read.onerror = () => { db.close(); reject(read.error) }
      read.onsuccess = () => { db.close(); resolve(read.result) }
    }
  }), accountId)
}

async function signIn(page: Page, accountId = owner, email = accountId === other
  ? 'p09-other@fixture.example.invalid' : 'p09@fixture.example.invalid') {
  await openSection(page, 'Tài khoản')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Mật khẩu', { exact: true }).fill('fixture-only')
  const login = page.waitForResponse((response) => response.url() === origin + '/api/v1/auth/login' && response.request().method() === 'POST')
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
  const reply = await login
  expect(reply.status()).toBe(200)
  await expect(page.getByText('Đã đăng nhập.')).toBeVisible()
  return reply
}

async function queueReview(page: Page) {
  await openSection(page, 'Ôn tập')
  await page.getByRole('link', { name: 'Bắt đầu kế hoạch' }).click()
  await page.getByLabel('Câu trả lời tiếng Nhật').fill('かくうねこ')
  await page.getByRole('button', { name: 'Nộp', exact: true }).click()
  await expect(page.getByText('Đúng độc lập', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Tạm dừng' }).click()
  await expect(page.getByText('1 lượt chờ đồng bộ')).toBeVisible()
}

function memorySync(page: Page) {
  return page.getByRole('button', { name: 'Đồng bộ lịch sử' })
}

function openMemory(page: Page) {
  return openSection(page, 'Ôn tập')
}

async function openAttention(page: Page) {
  const fold = page.locator('details').filter({ hasText: /^Cần chú ý/ })
  if (await fold.getAttribute('open') === null) await fold.locator('summary').click()
}

test('web review, lost ACK retry, paginated Pull and expired cursor recovery through local Worker', async ({ page }, info) => {
  await page.goto('/')
  await signIn(page)
  await queueReview(page)
  const queued = await browserState(page)
  const event = queued.pending[0].event
  expect(queued.cursor).toBeNull()
  expect(serverState().events).toEqual([])

  await openMemory(page)
  await openHistory(page)
  await expect(page.getByText(/1 lượt đã tính/)).toBeVisible()
  const sync = memorySync(page)
  let originalBatch: { batchId: string; deviceId: string; events: ReviewEvent[] } | undefined
  let lostAck: unknown
  await page.route(pushUrl, async (route) => {
    if (route.request().method() !== 'POST') { await route.continue(); return }
    originalBatch = route.request().postDataJSON()
    const response = await route.fetch({ maxRedirects: 0 })
    lostAck = await response.json()
    await route.abort('failed')
  })
  await sync.click()
  await expect(page.getByText('Yêu cầu chưa hoàn tất.', { exact: false })).toBeVisible()
  expect(lostAck).toEqual({ accepted: [event.eventId], duplicates: [], rejected: [] })
  expect(originalBatch?.events).toEqual([event])
  expect(serverState().events).toEqual([event])
  expect(await browserState(page)).toEqual(queued)
  await page.unroute(pushUrl)
  console.log('PASS web commit before ACK; lost reply retains original IndexedDB outbox and pending projection')

  appendConfigurations(51)
  const pullPages: { fromCursor: string | null; nextCursor: string; changes: unknown[]; hasMore: boolean }[] = []
  page.on('response', async (response) => {
    if (response.url().startsWith(origin + '/api/v1/sync/pull?') && response.status() === 200) {
      pullPages.push(await response.json())
    }
  })
  await page.reload()
  await signIn(page)
  expect(await browserState(page)).toEqual(queued)
  await openMemory(page)
  await openHistory(page)
  const retry = page.waitForResponse((response) => response.url() === pushUrl && response.request().method() === 'POST')
  await sync.click()
  const retryResponse = await retry
  expect(retryResponse.status()).toBe(200)
  expect(retryResponse.request().postDataJSON()).toMatchObject({ deviceId: originalBatch?.deviceId, events: [event] })
  expect(await retryResponse.json()).toEqual({ accepted: [], duplicates: [event.eventId], rejected: [] })
  const retried = serverState()
  await expect.poll(async () => (await browserState(page)).cursor).toBe(retried.cursor)
  expect(retried.events).toEqual([event])
  expect((await browserState(page)).pending).toEqual([])
  await expect.poll(() => pullPages.map((entry) => entry.changes.length)).toEqual([50, 2])
  expect(pullPages[0].hasMore).toBe(true)
  expect(pullPages[1].fromCursor).toBe(pullPages[0].nextCursor)
  expect(pullPages[1].hasMore).toBe(false)
  await expect(page.getByText(/1 lượt đã tính/)).toBeVisible()
  console.log('PASS retry after reload retains device and event ID; two Pull pages reach the server cursor')

  sql(`UPDATE public.review_journal SET recorded_at = now() - interval '31 days'
       WHERE owner_id = '${owner}' AND position = ${retried.rows};`)
  appendConfigurations(1)
  const snapshotUrl = origin + '/api/v1/sync/snapshot'
  const beforeSnapshot = await browserState(page)
  await page.route(snapshotUrl, (route) => route.abort('failed'))
  const expired = page.waitForResponse((response) => response.url().startsWith(origin + '/api/v1/sync/pull?') && response.status() === 410)
  await sync.click()
  expect(await (await expired).json()).toEqual({ code: 'CURSOR_EXPIRED' })
  await expect(page.getByText('Yêu cầu chưa hoàn tất.', { exact: false })).toBeVisible()
  expect(await browserState(page)).toEqual(beforeSnapshot)
  await page.unroute(snapshotUrl)
  await page.route(snapshotUrl, (route) => route.fulfill({ json: { schemaVersion: 1, changes: [], cursor: null } }))
  const emptySnapshot = page.waitForResponse((response) => response.url() === snapshotUrl && response.status() === 200)
  await sync.click()
  expect(await (await emptySnapshot).json()).toEqual({ schemaVersion: 1, changes: [], cursor: null })
  await expect(page.getByText('Yêu cầu chưa hoàn tất.', { exact: false })).toBeVisible()
  await expect(page.getByText(/1 lượt đã tính/)).toBeVisible()
  expect(await browserState(page)).toEqual(beforeSnapshot)
  await page.screenshot({ path: info.outputPath('p09-web-empty-snapshot.png') })
  await page.unroute(snapshotUrl)
  const snapshot = page.waitForResponse((response) => response.url() === snapshotUrl && response.status() === 200)
  await sync.click()
  const recovered = await (await snapshot).json()
  expect(recovered.cursor).toBe(serverState().cursor)
  await expect.poll(async () => (await browserState(page)).cursor).toBe(recovered.cursor)
  expect((await browserState(page)).journal).toEqual(recovered.changes)
  await expect(page.getByText(/1 lượt đã tính/)).toBeVisible()
  await expect(page.getByLabel('Mục tiêu ghi nhớ (%)')).toHaveValue('92')
  console.log('PASS expired cursor and interrupted snapshot preserve local journal; next snapshot restores cursor and visible memory')

  const canonical = serverState()
  expect(originalBatch).toBeDefined()
  for (const conflicting of [{ ...event, responseTimeMs: 1234 }, { ...event, eventId: randomUUID() }]) {
    const result = await page.request.post(pushUrl, {
      headers: { Authorization: `Bearer ${token}` },
      data: { ...originalBatch, batchId: randomUUID(), events: [conflicting] },
    })
    expect(result.status()).toBe(200)
    expect(await result.json()).toEqual({ accepted: [], duplicates: [], rejected: [{ eventId: conflicting.eventId, code: 'CONFLICT' }] })
    expect(serverState()).toEqual(canonical)
  }
  console.log('PASS changed body for a known ID and reused sequence both preserve the committed event')
  await page.screenshot({ path: info.outputPath('worker-sync-memory.png') })
})

test('E12-04 two browser clients Push together and Pull the committed journal', async ({ page, browser, baseURL }) => {
  const second = await browser.newContext({ baseURL })
  const bothAtPush = Promise.withResolvers<void>()
  try {
    const peers = [page, await second.newPage()]
    const batches: { deviceId: string; events: ReviewEvent[] }[] = []
    const baseline = serverState()
    await Promise.all(peers.map(async (peer) => {
      await peer.goto('/')
      await signIn(peer)
      await queueReview(peer)
      await openMemory(peer)
      await peer.route(pushUrl, async (route) => {
        if (route.request().method() === 'POST') {
          batches.push(route.request().postDataJSON())
          if (batches.length === peers.length) bothAtPush.resolve()
          await bothAtPush.promise
        }
        await route.continue()
      })
    }))
    await Promise.all(peers.map(async (peer) => {
      const push = peer.waitForResponse((response) => response.url() === pushUrl && response.request().method() === 'POST')
      await memorySync(peer).click()
      const reply = await push
      expect(reply.status()).toBe(200)
      expect(await reply.json()).toEqual({ accepted: [reply.request().postDataJSON().events[0].eventId], duplicates: [], rejected: [] })
    }))
    const [first, secondEvent] = batches.map(({ events }) => events[0])
    expect(batches[0].deviceId).not.toBe(batches[1].deviceId)
    expect(first.eventId).not.toBe(secondEvent.eventId)
    expect(first.memoryUnitId).toBe(secondEvent.memoryUnitId)
    const canonical = serverState()
    expect(canonical.events).toEqual(expect.arrayContaining([first, secondEvent]))
    expect(canonical.events).toHaveLength(baseline.events.length + 2)
    expect(canonical.rows).toBe(baseline.rows + 2)

    await Promise.all(peers.map(async (peer) => {
      await expect(memorySync(peer)).toBeEnabled()
      const pull = peer.waitForResponse((response) => response.url().startsWith(origin + '/api/v1/sync/pull?') &&
        response.request().method() === 'GET')
      await memorySync(peer).click()
      expect((await pull).status()).toBe(200)
      await expect.poll(() => browserState(peer)).toMatchObject({
        pending: [], cursor: canonical.cursor, journal: canonical.journal,
      })
      await openHistory(peer)
      await expect(peer.getByText(/2 lượt đã tính/)).toBeVisible()
    }))
    console.log('PASS E12-04 two distinct devices and IDs on one unit, two ACKs and both browser journals match DB')
  } finally {
    bothAtPush.resolve()
    await second.close()
  }
})

test('the chosen lesson and known marks follow the account to another browser', async ({ page, browser, baseURL }) => {
  const second = await browser.newContext({ baseURL })
  try {
    const peer = await second.newPage()
    const enter = async (client: Page) => {
      await connectCourse(client, { live: true })
      await client.goto('/')
      await signIn(client)
      await openSection(client, 'Lộ trình')
    }
    const study = async (client: Page, name: RegExp) => {
      await client.getByRole('link', { name }).click()
      await client.getByRole('button', { name: 'Học bài này' }).click()
      await expect(client).toHaveURL(/bai=/)
    }
    await enter(page)
    await page.getByRole('link', { name: /^Bài 14, Nhờ vả/ }).click()
    await page.getByRole('button', { name: 'Tôi đã biết bài này' }).click()
    await page.getByRole('button', { name: 'Đánh dấu đã biết', exact: true }).click()
    await expect(page.getByText('Đã học 23/23 mục, 100%')).toBeVisible()
    await openSection(page, 'Lộ trình')
    await study(page, /^Bài 15, /)
    await expect.poll(() => sql(`SELECT count(*) FROM htn_private.course_choice WHERE owner_id='${owner}'`)).toBe('24')

    await enter(peer)
    await expect(peer.getByRole('link', { name: 'Bài 14, Nhờ vả, đã xong' })).toBeVisible()
    await expect(peer.getByRole('link', { name: /^Bài 15, .*, đang học, 0%/ })).toBeVisible()

    await second.setOffline(true)
    await peer.getByRole('navigation', { name: 'Chọn tuyến' }).getByRole('link', { name: /N4/ }).click()
    await study(peer, /^Bài 26, /)
    await openSection(peer, 'Trang chủ')
    await expect(peer.getByText('Bạn đang ở N4, bài 26')).toBeVisible()
    await second.setOffline(false)
    await expect.poll(() => sql(`SELECT value->>'lesson' FROM htn_private.course_choice WHERE owner_id='${owner}' AND key='place'`)).toBe('26')

    await openSection(page, 'Trang chủ')
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await expect(page.getByText('Bạn đang ở N4, bài 26')).toBeVisible()
    await expect(page.getByText('Đang giữ chỗ ở N5 bài 15')).toBeVisible()
    expect(sql(`SELECT count(*) FROM htn_private.course_choice WHERE owner_id='${other}'`)).toBe('0')
  } finally { await second.close() }
})

test('E12-05 one browser switches accounts with a pending review after session expiry', async ({ page }, info) => {
  const before = serverState()
  const otherBefore = serverState(other)
  await page.goto('/')
  await signIn(page)
  await queueReview(page)
  const queued = await browserState(page)
  const [pending] = queued.pending
  await openMemory(page)

  const closedSession = sql(`DELETE FROM auth.sessions WHERE user_id = '${owner}' RETURNING id;`)
  expect(closedSession).toMatch(/^[a-f0-9-]{36}$/)
  const expired = page.waitForResponse((response) => response.url() === pushUrl && response.request().method() === 'POST')
  await memorySync(page).click()
  const expiredReply = await expired
  expect(expiredReply.status()).toBe(401)
  const reauthenticate = page.getByRole('status').filter({ hasText: 'đăng xuất rồi đăng nhập lại' })
  await expect(reauthenticate).toContainText('Lượt ôn vẫn được giữ trên máy.')
  await expect(reauthenticate.getByRole('link', { name: 'Vào Tài khoản' })).toHaveAttribute('href', '/ca-nhan')
  await openHistory(page)
  await page.getByText('Xem bốn mức và lịch sử', { exact: true }).first().click()
  await expect(page.getByText('Chờ đồng bộ', { exact: false })).toBeVisible()
  await page.screenshot({ path: info.outputPath('p09-web-revoked.png') })
  expect(await browserState(page)).toEqual(queued)
  expect(serverState()).toEqual(before)

  await reauthenticate.getByRole('link', { name: 'Vào Tài khoản' }).click()
  const logout = page.waitForResponse((response) => response.url() === origin + '/api/v1/auth/logout' && response.request().method() === 'POST')
  await page.getByRole('button', { name: 'Đăng xuất' }).click()
  expect((await logout).status()).toBe(204)
  await signIn(page, other)
  expect(await browserState(page, other)).toMatchObject({ pending: [], journal: [], cursor: null })
  await openMemory(page)
  const pullPattern = origin + '/api/v1/sync/pull?*'
  const emptyPage = { schemaVersion: 1, fromCursor: null, nextCursor: null, changes: [], hasMore: false }
  await page.route(pullPattern, (route) => route.fulfill({ json: emptyPage }))
  const emptyPull = page.waitForResponse((response) => response.url().startsWith(origin + '/api/v1/sync/pull?'))
  await memorySync(page).click()
  expect(await (await emptyPull).json()).toEqual(emptyPage)
  await expect(memorySync(page)).toBeEnabled()
  await expect(page.getByText('Chưa có lịch sử ôn.')).toBeVisible()
  await expect(reauthenticate).toHaveCount(0)
  expect((await browserState(page)).pending).toEqual([pending])
  await page.screenshot({ path: info.outputPath('p09-web-empty-pull.png') })
  await page.unroute(pullPattern)
  const otherPull = page.waitForResponse((response) => response.url().startsWith(origin + '/api/v1/sync/pull?') &&
    response.request().method() === 'GET')
  await memorySync(page).click()
  expect((await otherPull).status()).toBe(200)
  await expect.poll(() => browserState(page, other)).toMatchObject({
    pending: [], cursor: otherBefore.cursor, journal: otherBefore.journal,
  })
  expect((await browserState(page)).pending).toEqual([pending])
  expect(serverState(other)).toEqual(otherBefore)
  expect(serverState()).toEqual(before)

  await page.reload()
  expect((await browserState(page)).pending).toEqual([pending])
  await signIn(page)
  await openMemory(page)
  await openHistory(page)
  await page.getByText('Xem bốn mức và lịch sử', { exact: true }).first().click()
  await expect(page.getByText('Chờ đồng bộ', { exact: false })).toBeVisible()
  await page.screenshot({ path: info.outputPath('p09-web-pending-after-reload.png') })
  const renewed = sql(`SELECT id FROM auth.sessions WHERE user_id = '${owner}';`)
  expect(renewed).toMatch(/^[a-f0-9-]{36}$/)
  expect(renewed).not.toBe(closedSession)
  const retry = page.waitForResponse((response) => response.url() === pushUrl && response.request().method() === 'POST')
  await memorySync(page).click()
  const reply = await retry
  expect(reply.status()).toBe(200)
  expect(reply.request().postDataJSON()).toMatchObject({
    deviceId: expiredReply.request().postDataJSON().deviceId, events: [pending.event],
  })
  expect(await reply.json()).toEqual({ accepted: [pending.event.eventId], duplicates: [], rejected: [] })
  const canonical = serverState()
  expect(canonical.events).toHaveLength(before.events.length + 1)
  expect(canonical.events).toContainEqual(pending.event)
  await expect.poll(() => browserState(page)).toMatchObject({ pending: [], cursor: canonical.cursor, journal: canonical.journal })
  console.log('PASS E12-05 expired session returns 401, account B pulls only B, renewed A commits original event once')

  const synced = await browserState(page)
  expect(synced.pending).toEqual([])
  expect(sql(`DELETE FROM auth.sessions WHERE user_id = '${owner}' RETURNING id;`)).toBe(renewed)
  const rejectedRead = page.waitForResponse((response) => response.url().startsWith(origin + '/api/v1/sync/pull?'))
  await memorySync(page).click()
  const rejected = await rejectedRead
  expect(rejected.request().method()).toBe('GET')
  expect(rejected.status()).toBe(403)
  await expect(reauthenticate.getByRole('link', { name: 'Vào Tài khoản' })).toHaveAttribute('href', '/ca-nhan')
  expect(await browserState(page)).toEqual(synced)
  expect(serverState()).toEqual(canonical)
  await page.screenshot({ path: info.outputPath('p09-web-revoked-read.png') })
})

async function adminRequest(page: Page, path: string, body: object, status = 200) {
  const response = await page.request.post(origin + '/api/v1/' + path, {
    headers: { Authorization: process.env.HTN_P09_CONTENT_ADMIN ?? '' }, data: body,
  })
  expect(response.status()).toBe(status)
  return response.json()
}

test('E02 and CS-06 retain published provenance and exercise history after rollback', async ({ page }) => {
  const admin = (body: object, status = 200) => adminRequest(page, 'admin/content', body, status)
  await page.goto('/')
  const { accessToken } = await (await signIn(page)).json()
  const headers = { Authorization: 'Bearer ' + accessToken }
  const readPack = async (version?: number) => {
    const response = await page.request.get(origin + '/api/v1/content' + (version ? '/' + version : ''), { headers })
    expect(response.status()).toBe(200)
    const envelope = await response.json()
    expect(envelope.schemaVersion).toBe(1)
    expect(envelope.bytes).toBe(Buffer.byteLength(envelope.payload))
    expect(envelope.sha256).toBe(createHash('sha256').update(envelope.payload).digest('hex'))
    const pack = JSON.parse(envelope.payload) as { version: number; entries: ContentEntry[] }
    expect(pack.version).toBe(envelope.version)
    return { ...pack, generation: envelope.generation as number, digest: envelope.sha256 as string }
  }
  const baseline = await readPack()
  const before = serverState()
  const counts = sql('SELECT count(*) FROM public.content_release;')
  const entries: ContentEntry[] = JSON.parse(readFileSync(
    new URL('../../../packages/content/fixtures/p06-exercises.json', import.meta.url), 'utf8'))
  const source: ContentEntry['source'] = {
    url: 'https://fixtures.example.invalid/p09/cat-revision', license: 'FIXTURE', attribution: 'Nguồn giả đã sửa P09',
  }
  const cat = entries.find((entry) => entry.id === 'p04-fixture-vocab')!
  cat.source = source
  cat.senses[0].meaning = 'Mèo trong tưởng tượng'
  const extra = { ...cat, id: 'p09-extra', senses: [{ ...cat.senses[0], id: 'p09-extra-sense', unitId: 'p09-extra-unit' }],
    text: '試験猫', relatedIds: [] }
  delete extra.questions
  entries.push(extra)

  const overview = await admin({ action: 'inspect' })
  const excluded = [
    { ...cat, visibility: 'private' },
    { ...cat, source: { ...source, license: '' } },
    { ...cat, source: { ...source, license: 'NC-TEST' } },
  ]
  for (const entry of excluded) {
    expect(await admin({ action: 'import', entries: [entry] }, 400)).toEqual({ code: 'INVALID_ENTRIES' })
  }
  for (const run of [1, 2]) {
    expect(await admin({ action: 'preview', entries }), `preview ${run}`)
      .toEqual({ added: 1, updated: 1, unchanged: 2, removed: 0 })
  }
  expect(await admin({ action: 'inspect' })).toEqual(overview)
  expect(await readPack()).toEqual(baseline)
  expect(sql('SELECT count(*) FROM public.content_release;')).toBe(counts)
  console.log('PASS CS-02/03 private, missing and disallowed license excluded; two identical dry-runs leave state unchanged')

  const invalid = structuredClone(entries)
  invalid.find((entry) => entry.id === cat.id)!.senses[0].meaningKey = 'p09-incompatible-identity'
  const conflict = await admin({ action: 'import', entries: invalid })
  await admin({ action: 'approve', draftId: conflict.draftId })
  expect(await admin({ action: 'publish', draftId: conflict.draftId }, 409)).toEqual({ code: 'CONTENT_CONFLICT' })
  expect(await readPack()).toEqual(baseline)
  expect(sql('SELECT count(*) FROM public.content_release;')).toBe(counts)
  const draft = await admin({ action: 'import', entries })
  expect(draft.draftId).not.toBe(conflict.draftId)
  expect(await admin({ action: 'publish', draftId: draft.draftId }, 409)).toEqual({ code: 'REVIEW_REQUIRED' })
  expect(await readPack()).toEqual(baseline)
  await admin({ action: 'approve', draftId: draft.draftId })
  const published = await admin({ action: 'publish', draftId: draft.draftId })
  const active = await readPack()
  expect(active.version).toBe(published.version)
  expect(active.generation).toBe(baseline.generation + 1)
  expect(active.entries.find(({ id }) => id === cat.id)).toEqual(cat)
  expect((await readPack(baseline.version)).digest).toBe(baseline.digest)
  console.log('PASS CS-04/06 failed build and lack of review keep active pack; approved revision publishes with valid hash and attribution')

  await page.goto('/')
  await signIn(page)
  await queueReview(page)
  const queued = (await browserState(page)).pending[0].event
  expect(queued.contentVersion).toBe(active.version)
  expect(queued.questionRevisionId).toBe(`p06-${active.version}-cat-from-vietnamese`)
  const rolledBack = await admin({ action: 'rollback', generation: active.generation })
  expect(rolledBack).toEqual({ version: baseline.version, generation: active.generation + 1 })
  expect(await readPack()).toEqual({ ...baseline, generation: rolledBack.generation })
  expect(serverState()).toEqual(before)
  expect((await browserState(page)).pending.map(({ event }) => event)).toEqual([queued])

  await openMemory(page)
  await memorySync(page).click()
  await expect.poll(() => browserState(page)).toMatchObject({ pending: [] })
  const committed = serverState()
  expect(committed.events).toHaveLength(before.events.length + 1)
  expect(committed.events).toEqual(expect.arrayContaining([...before.events, queued]))
  await expect.poll(() => browserState(page)).toMatchObject({ cursor: committed.cursor, journal: committed.journal })
  await openSection(page, 'Bài tập')
  await expect(page.locator(`section[data-version="${baseline.version}"]`)).toBeVisible()
  const archived = page.waitForResponse((response) => response.url() === origin + '/api/v1/content/' + active.version)
  await page.locator(`button[data-version="${active.version}"]`).filter({ hasText: 'Đúng độc lập' }).click()
  expect((await archived).status()).toBe(200)
  await expect(page.locator('article').getByText('Nhập từ tiếng Nhật cho “mèo trong tưởng tượng”.', { exact: true })).toBeVisible()
  expect(await readPack(active.version)).toEqual({ ...active, generation: rolledBack.generation })
  console.log('PASS E02/CS-06 rollback preserves learning data, queued original version syncs and history opens archived revision and source')
})

test('E04 and E05 measure the schedule and exam results after correcting a bad rubric', async ({ page }) => {
  const noticeKey = 'p09-content-invalidation-notices'
  await page.addInitScript((key) => {
    const record = (channel: string) => {
      const calls: string[] = JSON.parse(sessionStorage.getItem(key) ?? '[]')
      sessionStorage.setItem(key, JSON.stringify([...calls, channel]))
    }
    window.Notification = new Proxy(window.Notification, {
      get: (target, property, receiver) => {
        if (property === 'permission') return 'granted'
        if (property === 'requestPermission') return async () => 'granted'
        return Reflect.get(target, property, receiver)
      },
      construct: () => {
        record('Notification')
        return new EventTarget()
      },
    })
    ServiceWorkerRegistration.prototype.showNotification = async () => record('showNotification')
  }, noticeKey)
  const readNotices = () => page.evaluate((key) => JSON.parse(sessionStorage.getItem(key) ?? '[]'), noticeKey)
  const [example]: ContentEntry[] = JSON.parse(readFileSync(
    new URL('../../../packages/content/fixtures/p06-exercises.json', import.meta.url), 'utf8'))
  const entries: ContentEntry[] = ['bad', 'control'].map((name) => {
    const unitId = 'p09-assessment-' + name
    return { ...example, id: unitId, text: name === 'bad' ? '架空猫' : '架空鳥', relatedIds: [],
      senses: [{ ...example.senses[0], id: unitId + '-sense', unitId }],
      questions: [{ id: unitId, unitId, kind: 'vn-jp', prompt: 'Câu giả P09 ' + name,
        answers: [name === 'bad' ? '偽の答え' : '架空鳥'], explanation: 'Dữ liệu giả để kiểm chấm.',
        hints: ['Gợi ý giả thứ nhất', 'Gợi ý giả thứ hai'] }],
    }
  })
  const admin = (body: object, status = 200) => adminRequest(page, 'admin/content', body, status)
  const publish = async (content: ContentEntry[]) => {
    const { draftId } = await admin({ action: 'import', entries: content })
    expect(await admin({ action: 'publish', draftId }, 409)).toEqual({ code: 'REVIEW_REQUIRED' })
    await admin({ action: 'approve', draftId })
    return (await admin({ action: 'publish', draftId })).version as number
  }
  const badVersion = await publish(entries)
  await page.goto('/')
  await page.evaluate(async () => {
    new Notification('P09 synthetic probe')
    await ServiceWorkerRegistration.prototype.showNotification('P09 synthetic probe')
  })
  expect(await readNotices()).toEqual(['Notification', 'showNotification'])
  await page.evaluate((key) => sessionStorage.removeItem(key), noticeKey)
  const login = await signIn(page)
  const { accessToken } = await login.json() as { accessToken: string }
  const readMemory = async () => {
    const response = await page.request.get(origin + '/api/v1/sync/memory', { headers: { Authorization: 'Bearer ' + accessToken } })
    expect(response.status()).toBe(200)
    return await response.json() as MemoryProjection
  }
  await openSection(page, 'Bài tập')
  await page.getByRole('button', { name: 'Làm đề luyện' }).click()
  for (const [name, answer] of [['bad', '架空猫'], ['control', '架空鳥']]) {
    await expect(page.getByText('Câu giả P09 ' + name, { exact: true })).toBeVisible()
    await page.getByLabel('Câu trả lời tiếng Nhật').fill(answer)
    await page.getByRole('button', { name: 'Nộp', exact: true }).click()
  }
  await expect(page.getByRole('heading', { name: 'Kết quả phiên' })).toBeVisible()
  const attempt = page.url()
  const readScore = () => page.getByText(/^Đúng độc lập \d+ · Có trợ giúp \d+ · Chưa đúng \d+ · Chưa chấm \d+$/).innerText()
  const beforeScore = await readScore()
  expect(beforeScore).toContain('Đúng độc lập 1 · Có trợ giúp 0 · Chưa đúng 1')
  const pending = (await browserState(page)).pending.map(({ event }) => event)
  const badReview = pending.find((event) => event.memoryUnitId === 'p09-assessment-bad')!
  const control = pending.find((event) => event.memoryUnitId === 'p09-assessment-control')!
  const badRevision = `p06-${badVersion}-p09-assessment-bad`
  expect(badReview).toMatchObject({ questionRevisionId: badRevision, outcome: 'incorrect', rating: 1 })
  expect(control).toMatchObject({ outcome: 'correct_independent', rating: 3 })
  const sync = async () => {
    await memorySync(page).click()
    await expect(memorySync(page)).toBeEnabled()
    const server = serverState()
    await expect.poll(() => browserState(page)).toMatchObject({ pending: [], cursor: server.cursor, journal: server.journal })
    return server
  }
  await openMemory(page)
  const committed = await sync()
  const before = await readMemory()
  const target = (projection: MemoryProjection, name: string) =>
    projection.units.find(({ memoryUnitId }) => memoryUnitId === 'p09-assessment-' + name)!
  const selectState = ({ card, evidence, history }: MemoryProjection['units'][number]) => ({ card, evidence, history })
  const badBefore = selectState(target(before, 'bad'))
  const controlBefore = selectState(target(before, 'control'))
  expect(badBefore).toMatchObject({ card: { reps: 1, dueMs: expect.any(Number) },
    evidence: { opportunities: 1, incorrect: 1 }, history: [{ eventId: badReview.eventId, applied: true }] })
  expect(controlBefore).toMatchObject({ card: { reps: 1, dueMs: expect.any(Number) },
    evidence: { opportunities: 1, incorrect: 0 }, history: [{ eventId: control.eventId, applied: true }] })

  const corrected = structuredClone(entries)
  corrected[0].questions![0].answers = ['架空猫']
  const fixedVersion = await publish(corrected)
  expect(fixedVersion).toBeGreaterThan(badVersion)
  expect(selectState(target(await readMemory(), 'bad'))).toEqual(badBefore)
  expect(serverState()).toEqual(committed)

  const invalidate = () => adminRequest(page, 'sync/memory/invalidate-question', { revisionId: badRevision })
  expect(await invalidate()).toEqual({ invalidated: 1 })
  expect(await invalidate()).toEqual({ invalidated: 0 })
  const afterJournal = await sync()
  expect(afterJournal.events).toEqual(committed.events)
  expect(afterJournal.rows).toBe(committed.rows + 1)
  const after = await readMemory()
  const badAfter = selectState(target(after, 'bad'))
  expect(badAfter).toMatchObject({ card: null, evidence: { opportunities: 0, incorrect: 0 },
    history: [{ eventId: badReview.eventId, applied: false, invalidated: 'content_error' }] })
  expect(selectState(target(after, 'control'))).toEqual(controlBefore)
  const badCard = page.getByRole('article').filter({ has: page.getByRole('heading', { name: /^架空猫 / }) })
  await openHistory(page)
  await expect(badCard.getByText('0 sai · 0 có gợi ý · 0 lượt gọi nhớ')).toBeVisible()
  await expect(badCard.getByText(/Đến hạn/)).toHaveCount(0)

  await openSection(page, 'Bài tập')
  await page.locator(`button[data-version="${badVersion}"]`).filter({ hasText: 'Chưa đúng · Đã vô hiệu' }).click()
  await expect(page.getByText('Đã vô hiệu. Lượt này được giữ trong lịch sử và loại khỏi đánh giá.')).toBeVisible()
  await page.getByRole('link', { name: 'Tiếp tục Làm đề luyện', exact: true }).click()
  await expect(page).toHaveURL(attempt)
  const expectedScore = 'Đúng độc lập 1 · Có trợ giúp 0 · Chưa đúng 0 · Chưa chấm 0'
  await expect.poll(readScore).toBe(expectedScore)
  await expect(page.getByText('Câu giả P09 bad · Đã vô hiệu', { exact: true })).toBeVisible()
  const afterScore = await readScore()
  console.log(`PASS E04-03 bad due ${badBefore.card?.dueMs} -> none; control keeps due ${controlBefore.card?.dueMs}`)
  console.log(`E05-03 archived exam counts before: ${beforeScore}; after: ${afterScore}`)
  await page.reload()
  await signIn(page)
  await openSection(page, 'Bài tập')
  await page.getByRole('link', { name: 'Tiếp tục Làm đề luyện', exact: true }).click()
  await expect.poll(readScore).toBe(expectedScore)
  await expect(page.getByText('Câu giả P09 bad · Đã vô hiệu', { exact: true })).toBeVisible()
  expect(await readNotices()).toEqual([])
  console.log(`PASS E04-03 web notice ledger: 2/2 probes recorded; 0 native page notice calls through reload; ${badRevision}; bad ${badReview.eventId}; control ${control.eventId}`)

  await page.getByRole('link', { name: 'Tạm dừng' }).click()
  await expect(page.locator(`section[data-version="${fixedVersion}"]`)).toBeVisible()
  await page.getByRole('button', { name: 'Làm đề luyện' }).click()
  await expect(page.getByText('Câu giả P09 bad', { exact: true })).toBeVisible()
  await page.getByLabel('Câu trả lời tiếng Nhật').fill('架空猫')
  await page.getByRole('button', { name: 'Nộp', exact: true }).click()
  await expect.poll(async () => (await browserState(page)).pending).toMatchObject([{
    event: { questionRevisionId: `p06-${fixedVersion}-p09-assessment-bad`, outcome: 'correct_independent', rating: 3 },
  }])
  console.log('PASS E05-03 the same answer is marked correct by the new revision')
})

test('E04-03 Undo rejects the older review and restores the previous schedule through the local Worker', async ({ page }) => {
  await page.goto('/')
  const login = await signIn(page)
  const { accessToken } = await login.json() as { accessToken: string }
  const headers = { Authorization: 'Bearer ' + accessToken }
  const api = origin + '/api/v1/sync/'
  const deviceId = randomUUID()
  const start = Date.now() + 10_000
  const review = (unit: string, sequence: number): ReviewEvent => ({
    schemaVersion: 1, type: 'review.completed', eventId: randomUUID(), memoryUnitId: unit,
    deviceSequence: sequence, occurredAt: new Date(start + sequence * 1000).toISOString(),
    schedulerConfigId: DEFAULT_SCHEDULER_ID,
    contentVersion: 2, outcome: 'correct_independent', rating: 3,
  })
  const a = review('fixture-unit', 1)
  const control = review('fixture-unit-v2', 2)
  const b = review(a.memoryUnitId, 3)
  const push = async (...events: ReviewEvent[]) => {
    const response = await page.request.post(pushUrl, { headers, data: { batchId: randomUUID(), deviceId, events } })
    expect(response.status()).toBe(200)
    expect(await response.json()).toEqual({ accepted: events.map(({ eventId }) => eventId), duplicates: [], rejected: [] })
  }
  const memory = async () => {
    const response = await page.request.get(api + 'memory', { headers })
    expect(response.status()).toBe(200)
    const { units } = await response.json() as MemoryProjection
    return { target: units.find((unit) => unit.memoryUnitId === a.memoryUnitId)!,
      control: units.find((unit) => unit.memoryUnitId === control.memoryUnitId)! }
  }
  const undo = (eventId: string) => page.request.post(api + 'memory/undo', { headers, data: { eventId } })

  await push(a, control)
  const baseline = await memory()
  await push(b)
  await openMemory(page)
  await memorySync(page).click()
  const article = page.getByRole('article').filter({ has: page.getByRole('heading', { name: a.memoryUnitId, exact: true }) })
  await openHistory(page)
  await expect(article.getByText(/2 lượt đã tính/)).toBeVisible()
  const before = await memory()
  expect(before.target.card?.dueMs).not.toBe(baseline.target.card?.dueMs)
  const committed = serverState()
  const denied = await undo(a.eventId)
  expect(denied.status()).toBe(409)
  expect(await denied.json()).toEqual({ code: 'NOT_LATEST_REVIEW' })
  expect(serverState()).toEqual(committed)
  const state = ({ card, history, evidence }: MemoryProjection['units'][number]) => ({ card, history, evidence })
  const deniedState = await memory()
  expect(state(deniedState.target)).toEqual(state(before.target))
  expect(state(deniedState.control)).toEqual(state(before.control))
  console.log('PASS E04-03 Undo A returns 409 while B is valid, preserving schedule and journal')

  const response = page.waitForResponse((reply) => reply.url() === api + 'memory/undo')
  await page.getByRole('button', { name: 'Hoàn tác lượt ôn mới nhất' }).click()
  const undone = await response
  expect(undone.status()).toBe(200)
  expect(undone.request().postDataJSON()).toEqual({ eventId: b.eventId })
  await expect(article.getByText(/1 lượt đã tính/)).toBeVisible()
  const after = await memory()
  expect(after.target.card).toEqual(baseline.target.card)
  expect(after.target.evidence).toEqual(baseline.target.evidence)
  expect(state(after.control)).toEqual(state(baseline.control))
  expect(after.target.history).toHaveLength(2)
  expect(after.target.history).toEqual(expect.arrayContaining([
    expect.objectContaining({ eventId: a.eventId, applied: true }),
    expect.objectContaining({ eventId: b.eventId, applied: false, invalidated: 'undo' }),
  ]))
  const invalidated = serverState()
  expect(invalidated.events).toEqual(committed.events)
  expect(invalidated.rows).toBe(committed.rows + 1)
  expect(invalidated.journal.at(-1)).toMatchObject({
    change: { type: 'review.invalidated', targetEventId: b.eventId, reason: 'undo' },
  })
  expect((await undo(b.eventId)).status()).toBe(200)
  expect(serverState()).toEqual(invalidated)
  await page.reload()
  await signIn(page)
  await openMemory(page)
  await openHistory(page)
  await article.getByText('Xem bốn mức và lịch sử').click()
  await expect(article.getByText(/Đã vô hiệu/)).toBeVisible()
  await expect(article.getByText(/1 lượt đã tính/)).toBeVisible()
  const reopened = await memory()
  expect(state(reopened.target)).toEqual(state(after.target))
  expect(state(reopened.control)).toEqual(state(after.control))
  console.log('PASS E04-03 Undo B restores A schedule, preserves B history and control; retry/reopen preserve state')
  console.log('E04-03 fixture', JSON.stringify({
    a: a.eventId, b: b.eventId, control: control.eventId, marker: invalidated.journal.at(-1),
    dueA: baseline.target.card?.dueMs, dueB: before.target.card?.dueMs,
    dueAfterUndo: after.target.card?.dueMs, controlDue: after.control.card?.dueMs,
  }))
})

test('E04-02 recall, reveal, lookup and passive listening keep one target history consistent', async ({ page }) => {
  const [entry]: ContentEntry[] = JSON.parse(readFileSync(
    new URL('../../../packages/content/fixtures/p06-exercises.json', import.meta.url), 'utf8'))
  const unitId = 'p09-recall-modes'
  const questions = entry.questions!.filter(({ kind }) => kind === 'vn-jp' || kind === 'listening')
    .map((question) => ({ ...question, id: unitId + '-' + question.kind, unitId }))
  const admin = (body: object) => adminRequest(page, 'admin/content', body)
  const { draftId } = await admin({ action: 'import', entries: [{ ...entry, id: unitId, relatedIds: [],
    senses: [{ ...entry.senses[0], id: unitId + '-sense', unitId }], questions }] })
  await admin({ action: 'approve', draftId })
  const { version } = await admin({ action: 'publish', draftId })

  await page.addInitScript(() => {
    const spoken: { text: string; lang: string }[] = []
    const speaker = window.speechSynthesis
    Object.defineProperty(window, 'SpeechSynthesisUtterance', {
      value: class { constructor(readonly text: string) {} },
    })
    Object.defineProperties(speaker, {
      getVoices: { value: () => [{ lang: 'ja-JP', localService: true }] },
      cancel: { value: () => {} },
      speak: { value: ({ text, lang }: SpeechSynthesisUtterance) => { spoken.push({ text, lang }) } },
    })
    Object.defineProperty(window, 'p09Spoken', { value: spoken })
  })
  await page.goto('/')
  const login = await signIn(page)
  const { accessToken } = await login.json() as { accessToken: string }
  const memory = async () => {
    const response = await page.request.get(origin + '/api/v1/sync/memory', { headers: { Authorization: 'Bearer ' + accessToken } })
    expect(response.status()).toBe(200)
    const { units, config } = await response.json() as MemoryProjection
    return { unit: units.find((item) => item.memoryUnitId === unitId), config }
  }
  const practice = async (kind: 'vn-jp' | 'listening') => {
    await openSection(page, 'Bài tập')
    await expect(page.locator(`section[data-version="${version}"]`)).toBeVisible()
    await page.getByLabel('Dạng câu luyện').selectOption(kind)
    await page.getByRole('button', { name: 'Bắt đầu luyện' }).click()
    await expect(page.getByText(questions.find((question) => question.kind === kind)!.prompt, { exact: true })).toBeVisible()
  }
  const finishRecall = async (feedback: 'Đúng độc lập' | 'Có trợ giúp') => {
    await page.getByLabel('Câu trả lời tiếng Nhật').fill('かくうねこ')
    await page.getByRole('button', { name: 'Nộp', exact: true }).click()
    await expect(page.getByText(feedback, { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click()
    await page.getByRole('button', { name: 'Về Bài tập' }).click()
    await openMemory(page)
    await memorySync(page).click()
    await expect(memorySync(page)).toBeEnabled()
    const stored = serverState()
    await expect.poll(() => browserState(page)).toMatchObject({ pending: [], cursor: stored.cursor })
    return stored.events.filter((event) => event.memoryUnitId === unitId)
  }
  const original = await memory()
  expect(original.unit).toBeUndefined()
  await practice('vn-jp')
  const independentEvents = await finishRecall('Đúng độc lập')
  const independent = (await memory()).unit!
  expect(independentEvents).toHaveLength(1)
  expect(independentEvents[0]).toMatchObject({ mode: 'recall', rating: 3, outcome: 'correct_independent' })
  expect(independent.card).toMatchObject({ reps: 1, dueMs: expect.any(Number) })
  expect(independent.history).toMatchObject([{ applied: true, eventId: independentEvents[0].eventId }])
  console.log('E04-02 fixture', JSON.stringify({ step: 'independent', events: 1, card: independent.card }))

  for (const step of ['reveal', 'lookup'] as const) {
    await practice('vn-jp')
    await page.getByRole('button', { name: 'Công cụ học', exact: true }).click()
    const beforeSearch = await browserState(page)
    if (step === 'lookup') {
      await page.getByLabel('Tìm học liệu').fill(entry.text)
      await expect(page.getByRole('button', { name: 'Lật thẻ của câu này' })).toBeVisible()
      await expect(page.getByText(/Lượt đúng sẽ được ghi có trợ giúp/)).toHaveCount(0)
      expect(await browserState(page)).toEqual(beforeSearch)
    }
    await page.getByRole('button', { name: 'Lật thẻ của câu này' }).click()
    await expect(page.getByText(/Lượt đúng sẽ được ghi có trợ giúp/)).toBeVisible()
    expect(await browserState(page)).toEqual(beforeSearch)
    const events = await finishRecall('Có trợ giúp')
    const { unit, config } = await memory()
    const assisted = step === 'reveal' ? 1 : 2
    expect(events).toHaveLength(1 + assisted)
    expect(events.filter((event) => event.outcome === 'correct_assisted')).toEqual(
      Array.from({ length: assisted }, () => expect.objectContaining({ rating: null, mode: 'recall', hintLevel: 3 })))
    expect(unit?.card).toEqual(independent.card)
    expect(unit?.history.filter(({ applied }) => applied)).toEqual(independent.history)
    expect(unit?.history.filter(({ outcome }) => outcome === 'correct_assisted')).toHaveLength(assisted)
    expect(unit?.evidence).toMatchObject({ assisted, opportunities: 1 + assisted })
    expect(config).toEqual(original.config)
    console.log('E04-02 fixture', JSON.stringify({ step, events: events.length, card: unit?.card, assisted }))
  }

  const beforeListen = await memory()
  const stored = serverState()
  await practice('listening')
  const local = await browserState(page)
  await page.getByRole('button', { name: 'Nghe tiếng Nhật' }).click()
  const spoken = await page.evaluate(() => Reflect.get(window, 'p09Spoken'))
  expect(spoken).toEqual([{ text: questions.find(({ kind }) => kind === 'listening')!.audio, lang: 'ja-JP' }])
  await page.getByRole('link', { name: 'Tạm dừng' }).click()
  expect(await browserState(page)).toEqual(local)
  expect(serverState()).toEqual(stored)
  const afterListen = await memory()
  expect(afterListen.unit?.card).toEqual(beforeListen.unit?.card)
  expect(afterListen.unit?.history).toEqual(beforeListen.unit?.history)
  expect(afterListen.unit?.evidence).toEqual(beforeListen.unit?.evidence)
  expect(afterListen.config).toEqual(beforeListen.config)
  console.log('E04-02 fixture', JSON.stringify({ step: 'passive', events: afterListen.unit?.history.length, card: afterListen.unit?.card }))

  await openMemory(page)
  const article = page.getByRole('article').filter({ has: page.getByRole('heading', { name: /^架空猫 / }) })
  await openHistory(page)
  await expect(article.getByText(/1 lượt đã tính/)).toBeVisible()
  const preview = article.getByRole('list').first()
  await expect(preview.getByRole('listitem')).toHaveCount(2)
  await expect(preview.getByText(/^Học lại ·/)).toBeVisible()
  await expect(preview.getByText(/^Tốt ·/)).toBeVisible()
  await article.getByText('Xem bốn mức và lịch sử').click()
  await expect(article.locator('details ul').first().getByRole('listitem')).toHaveCount(4)
  await expect(article.getByText(/Ngoài lịch gọi nhớ/)).toHaveCount(2)
  console.log('PASS E04-02 independent=1 rated; reveal+lookup=2 assisted; passive playback adds no event; preview 2/4')
})

test('E04-02 saves retention and isolates response time from FSRS scheduling', async ({ page }) => {
  const retentionOwner = process.env.HTN_P09_RETENTION_OWNER!
  expect(retentionOwner).toMatch(/^[a-f0-9-]{36}$/)
  const previewAt = new Date('2026-01-10T12:00:00Z')
  await page.clock.setFixedTime(previewAt)
  await page.goto('/')
  const login = await signIn(page, retentionOwner, 'p09-retention@fixture.example.invalid')
  const session = await login.json() as { accessToken: string; ownerId: string }
  expect(session.ownerId).toBe(retentionOwner)
  const { accessToken } = session
  const headers = { Authorization: 'Bearer ' + accessToken }
  const api = origin + '/api/v1/sync/'
  const deviceId = randomUUID()
  const event = (sequence: number, occurredAt: string, schedulerConfigId = DEFAULT_SCHEDULER_ID): ReviewEvent => ({
    schemaVersion: 1, type: 'review.completed', eventId: randomUUID(), memoryUnitId: 'fixture-unit',
    deviceSequence: sequence, occurredAt, schedulerConfigId, contentVersion: 2,
    mode: 'recall', outcome: 'correct_independent', rating: 3, responseTimeMs: 250,
  })
  const push = async (events: ReviewEvent[]) => {
    const response = await page.request.post(pushUrl, { headers, data: { batchId: randomUUID(), deviceId, events } })
    expect(response.status()).toBe(200)
    expect(await response.json()).toEqual({ accepted: events.map(({ eventId }) => eventId), duplicates: [], rejected: [] })
  }
  const snapshot = async () => {
    const response = await page.request.get(api + 'snapshot', { headers })
    expect(response.status()).toBe(200)
    return readSnapshot(await response.json())
  }
  const project = async (changes: Awaited<ReturnType<typeof snapshot>>['changes']) =>
    replayMemory(changes, [], previewAt.getTime())
  const sync = async () => {
    await memorySync(page).click()
    const cursor = (await snapshot()).cursor
    await expect.poll(async () => (await browserState(page, retentionOwner)).cursor).toBe(cursor)
    await expect(memorySync(page)).toBeEnabled()
  }
  await openMemory(page)
  const input = page.getByLabel('Mục tiêu ghi nhớ (%)')
  const openGoal = () => page.getByText('Đổi mục tiêu ghi nhớ', { exact: true }).click()
  await openGoal()
  expect((await snapshot()).changes).toEqual([])
  await expect(input).toHaveValue('90')
  await push([
    event(1, '2026-01-01T12:00:00Z'), event(2, '2026-01-02T12:00:00Z'), event(3, '2026-01-05T12:00:00Z'),
  ])
  await sync()
  const old = await snapshot()
  const before = await project(old.changes)
  expect(before.config).toMatchObject({ id: DEFAULT_SCHEDULER_ID, retention: 0.9 })
  expect(before.units[0].card?.reps).toBe(3)
  const article = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'fixture-unit', exact: true }) })
  await openHistory(page)
  const preview = article.locator('details ul').first().getByRole('listitem')
  const labels = ['Học lại', 'Khó', 'Tốt', 'Dễ']
  const expectedPreview = (unit: MemoryProjection['units'][number]) =>
    page.evaluate(({ dates, labels }) => {
      const format = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' })
      return dates.map((date, i) => labels[i] + ' · ' + format.format(date))
    }, { dates: unit.preview.map(({ dueMs }) => dueMs), labels })

  await article.getByText('Xem bốn mức và lịch sử').click()
  await expect(preview).toHaveText(await expectedPreview(before.units[0]))
  await input.fill('97')
  const savedResponse = page.waitForResponse((response) => response.url() === api + 'memory/config')
  await page.getByRole('button', { name: 'Lưu mục tiêu' }).click()
  const saved = await savedResponse
  expect(saved.status()).toBe(200)
  const { configId } = await saved.json() as { configId: string }
  const changed = await snapshot()
  const configured = await project(changed.changes)
  expect(changed.changes.slice(0, -1)).toEqual(old.changes)
  expect(changed.changes.at(-1)?.change).toEqual({ type: 'scheduler.configured', configId, retention: 0.97 })
  expect(configured.config).toMatchObject({ id: configId, retention: 0.97 })
  expect(configured.units[0].card).toEqual(before.units[0].card)
  const goodBefore = before.units[0].preview[2].dueMs
  const goodAfter = configured.units[0].preview[2].dueMs
  expect(goodAfter).toBeLessThan(goodBefore)
  await expect(preview).toHaveText(await expectedPreview(configured.units[0]))

  const next = event(4, previewAt.toISOString(), configId)
  await push([next])
  await sync()
  const final = await snapshot()
  const withTime = (responseTimeMs: number, schedulerConfigId = configId) => final.changes.map((entry) => {
    const change = entry.change
    return change.type === 'review.completed' && change.event.eventId === next.eventId
      ? { ...entry, change: { ...change, event: { ...change.event, responseTimeMs, schedulerConfigId } } }
      : entry
  })
  const fast = await project(withTime(250))
  const slow = await project(withTime(60_000))
  expect(slow).toEqual(fast)
  const defaultCounterfactual = await project(withTime(250, DEFAULT_SCHEDULER_ID))
  expect(fast.units[0].card!.dueMs).toBe(goodAfter)
  expect(defaultCounterfactual.units[0].card!.dueMs).toBe(goodBefore)
  expect(fast.units[0].card?.reps).toBe(4)
  const actual = await page.request.get(api + 'memory', { headers })
  expect(actual.status()).toBe(200)
  expect(await actual.json()).toMatchObject({ config: { id: configId, retention: 0.97 },
    units: [{ memoryUnitId: 'fixture-unit', card: fast.units[0].card }] })
  const displayedDue = await page.evaluate((due) =>
    new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' }).format(due), goodAfter)
  await page.reload()
  await signIn(page, retentionOwner, 'p09-retention@fixture.example.invalid')
  await openMemory(page)
  await openGoal()
  await openHistory(page)
  await expect(input).toHaveValue('97')
  await expect(article.getByText('Đến hạn ' + displayedDue + ' · 4 lượt đã tính', { exact: true })).toBeVisible()
  console.log('PASS E04-02 retention fixture', JSON.stringify({
    retentionDefault: 0.9, retentionSaved: 0.97, priorDue: before.units[0].card?.dueMs,
    previewDefault: before.units[0].preview, previewSaved: configured.units[0].preview,
    newDue: fast.units[0].card?.dueMs, defaultCounterfactualDue: defaultCounterfactual.units[0].card?.dueMs,
    responseTimeMs: [250, 60_000], card: fast.units[0].card,
  }))
})

test('E04-04 uses a different recall question for practice now and later without changing config', async ({ page }, info) => {
  const [example]: ContentEntry[] = JSON.parse(readFileSync(
    new URL('../../../packages/content/fixtures/p06-exercises.json', import.meta.url), 'utf8'))
  const weak = 'p09-weak-a'
  const otherUnit = 'p09-weak-c'
  const original = 'p09-weak-original'
  const alternative = 'p09-weak-alternative'
  const entries = [weak, otherUnit].map((unitId) => ({
    ...example, id: unitId, text: unitId === weak ? '架空猫' : '架空鳥', relatedIds: [],
    senses: [{ ...example.senses[0], id: unitId + '-sense', unitId }],
    questions: (unitId === weak ? [original, alternative] : ['p09-weak-control']).map((id) => ({
      id, unitId, kind: 'vn-jp', prompt: 'Câu giả ' + id, answers: [unitId === weak ? '架空猫' : '架空鳥'],
      explanation: 'Dữ liệu giả.', hints: ['Gợi ý giả', 'Giải thích giả'],
    })),
  }))
  const admin = (body: object) => adminRequest(page, 'admin/content', body)
  const publish = async (content: typeof entries) => {
    const { draftId } = await admin({ action: 'import', entries: content })
    await admin({ action: 'approve', draftId })
    return (await admin({ action: 'publish', draftId })).version as number
  }
  const version = await publish(entries)
  const revision = (id: string) => `p06-${version}-${id}`
  await page.goto('/')
  const login = await signIn(page)
  const { accessToken } = await login.json() as { accessToken: string }
  const headers = { Authorization: 'Bearer ' + accessToken }
  const api = origin + '/api/v1/sync/'
  const projection = async () => {
    const response = await page.request.get(api + 'memory', { headers })
    expect(response.status()).toBe(200)
    return await response.json() as MemoryProjection
  }
  const event = (unit: string, sequence: number, incorrect = false): ReviewEvent => ({
    schemaVersion: 1, type: 'review.completed', eventId: randomUUID(), memoryUnitId: unit,
    occurredAt: new Date(Date.UTC(2026, 0, sequence, 12)).toISOString(), deviceSequence: sequence,
    schedulerConfigId: DEFAULT_SCHEDULER_ID, contentVersion: version, mode: 'recall',
    outcome: incorrect ? 'incorrect' : 'correct_independent', rating: incorrect ? 1 : 3,
    questionRevisionId: revision(unit === weak ? original : 'p09-weak-control'),
    ...(incorrect ? { confusedWithUnitId: otherUnit } : {}),
  })
  const events = [event(weak, 1, true), event(weak, 2), event(weak, 3, true), event(otherUnit, 4)]
  const initial = await projection()
  const pushed = await page.request.post(pushUrl, { headers, data: { batchId: randomUUID(), deviceId: randomUUID(), events } })
  expect(pushed.status()).toBe(200)
  expect(await pushed.json()).toEqual({ accepted: events.map(({ eventId }) => eventId), duplicates: [], rejected: [] })

  await openMemory(page)
  await memorySync(page).click()
  const article = (name: RegExp) => page.getByRole('article').filter({ has: page.getByRole('heading', { name }) })
  const target = page.locator('details').filter({ hasText: /^Cần chú ý/ }).getByRole('listitem').filter({ has: page.getByRole('heading', { name: /^架空猫 / }) })
  const control = article(/^架空鳥 /)
  await openHistory(page)
  await expect(article(/^架空猫 /).getByText('2 sai · 0 có gợi ý · 3 lượt gọi nhớ')).toBeVisible()
  await openAttention(page)
  await expect(target.getByText(/Nhầm với 架空鳥 .* · 2 lần · lần cuối/)).toBeVisible()
  await expect(target.getByText('So sánh hai mục đã nhầm.')).toBeVisible()
  await expect(control.getByText('0 sai · 0 có gợi ý · 1 lượt gọi nhớ')).toBeVisible()
  await expect(control.getByText(/Nhầm với/)).toHaveCount(0)
  const after = await projection()
  expect(after.units.find(({ memoryUnitId }) => memoryUnitId === weak)?.evidence).toMatchObject({
    opportunities: 3, incorrect: 2, rehabilitation: 'compare',
    confusions: [{ memoryUnitId: otherUnit, count: 2, lastAtMs: Date.parse(events[2].occurredAt) }],
  })
  expect(after.units.find(({ memoryUnitId }) => memoryUnitId === otherUnit)?.evidence).toMatchObject({
    opportunities: 1, incorrect: 0, confusions: [], rehabilitation: null,
  })
  const submitAlternate = async () => {
    await expect(page.getByText('Câu giả ' + alternative, { exact: true })).toBeVisible()
    await expect(page.getByText('Câu giả ' + original, { exact: true })).toHaveCount(0)
    await page.getByLabel('Câu trả lời tiếng Nhật').fill('架空猫')
    await page.getByRole('button', { name: 'Nộp', exact: true }).click()
    await expect(page.getByText('Đúng độc lập', { exact: true })).toBeVisible()
    const pending = (await browserState(page)).pending.map(({ event }) => event)
      .filter((event) => event.memoryUnitId === weak)
    expect(pending.at(-1)?.questionRevisionId).toBe(revision(alternative))
    await page.getByRole('button', { name: 'Tiếp tục' }).click()
    await page.getByRole('button', { name: 'Về Bài tập' }).click()
    return pending.at(-1)!.eventId
  }
  await target.getByRole('button', { name: 'Luyện ngay', exact: true }).click()
  const nowEvent = await submitAlternate()
  await openMemory(page)
  await openAttention(page)
  await target.getByRole('button', { name: 'Luyện sau', exact: true }).click()
  await expect(target.getByText('Đã lưu bài luyện.')).toBeVisible()
  await expect(page).toHaveURL(/\/on-tap$/)
  await page.reload()
  await signIn(page)
  await openSection(page, 'Bài tập')
  await page.getByRole('link', { name: 'Tiếp tục Luyện lại' }).click()
  const laterEvent = await submitAlternate()
  expect(laterEvent).not.toBe(nowEvent)
  await openMemory(page)
  await memorySync(page).click()
  await openAttention(page)
  await expect.poll(() => serverState().events.filter(({ eventId }) => [nowEvent, laterEvent].includes(eventId))
    .map(({ questionRevisionId }) => questionRevisionId)).toEqual([revision(alternative), revision(alternative)])

  await target.getByRole('button', { name: 'Luyện sau', exact: true }).click()
  await expect(target.getByText('Đã lưu bài luyện.')).toBeVisible()
  const savedLink = await target.getByRole('link', { name: 'Mở bài đã lưu' }).getAttribute('href')
  expect(savedLink).toMatch(/^\/hoc\?nhap=/)
  const beforeUpdate = serverState()
  const queuedBeforeUpdate = await browserState(page)
  const onlyOriginal = entries.map((entry) => ({
    ...entry, questions: entry.questions.filter(({ id }) => id !== alternative),
  }))
  const newVersion = await publish(onlyOriginal)
  expect(newVersion).toBeGreaterThan(version)
  const archived = await page.request.get(origin + '/api/v1/content/' + version, { headers })
  expect(archived.status()).toBe(200)
  expect(await archived.json()).toMatchObject({ version, payload: expect.stringContaining(alternative), invalidQuestionRevisions: [] })

  await page.reload()
  await signIn(page)
  await openSection(page, 'Bài tập')
  const savedDraft = page.getByRole('link', { name: 'Tiếp tục Luyện lại' })
  await expect(savedDraft).toHaveAttribute('href', savedLink!)
  await savedDraft.click()
  await expect(page.getByRole('status').filter({ hasText: 'Câu luyện lại không còn trong bộ bài hiện tại.' })).toBeVisible()
  await expect(page.getByText('Câu giả ' + alternative, { exact: true })).toHaveCount(0)
  await expect(page.getByText('Câu giả ' + original, { exact: true })).toHaveCount(0)
  await expect(page.getByLabel('Câu trả lời tiếng Nhật')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Nộp', exact: true })).toHaveCount(0)
  expect(serverState()).toEqual(beforeUpdate)
  expect(await browserState(page)).toEqual(queuedBeforeUpdate)
  await page.screenshot({ path: info.outputPath('p09-e04-saved-practice-withdrawn.png'), fullPage: true })
  await page.getByRole('link', { name: 'Về Ôn tập', exact: true }).click()
  await openAttention(page)
  await target.getByRole('button', { name: 'Luyện ngay', exact: true }).click()
  await expect(target.getByText('Chưa có câu luyện thay thế cho mục này.')).toBeVisible()
  await expect(page).toHaveURL(/\/on-tap$/)
  await target.getByRole('button', { name: 'Luyện sau', exact: true }).click()
  await expect(target.getByText('Chưa có câu luyện thay thế cho mục này.')).toBeVisible()
  await expect(target.getByRole('link', { name: 'Mở bài đã lưu' })).toHaveCount(0)

  const configHash = (config: MemoryProjection['config']) => createHash('sha256').update(JSON.stringify(config)).digest('hex')
  const final = await projection()
  expect(after.config).toEqual(initial.config)
  expect(final.config).toEqual(initial.config)
  await page.screenshot({ path: info.outputPath('p09-e04-no-alternative.png'), fullPage: true })
  console.log('E04-04 fixture', JSON.stringify({
    confusion: [weak, otherUnit], count: 2, denominator: 3,
    sourceRevision: revision(original), nowRevision: revision(alternative), laterRevision: revision(alternative),
    onlyOriginalRevision: `p06-${newVersion}-${original}`,
    savedDraftAfterPublish: 'blocked; journal and pending unchanged',
    configBefore: configHash(initial.config), configAfter: configHash(final.config),
  }))

  // Keep the question in the active pack and invalidate its revision through the admin route.
  const markedVersion = await publish(entries)
  const markedRevision = `p06-${markedVersion}-${alternative}`
  const currentPack = () => page.request.get(origin + '/api/v1/content', { headers })
  await expect(await (await currentPack()).json()).toMatchObject({
    version: markedVersion, payload: expect.stringContaining(alternative), invalidQuestionRevisions: [],
  })
  await target.getByRole('button', { name: 'Luyện sau', exact: true }).click()
  const markedLink = await target.getByRole('link', { name: 'Mở bài đã lưu' }).getAttribute('href')
  expect(markedLink).toMatch(/^\/hoc\?nhap=/)
  const journalBeforeMarker = serverState()
  const queueBeforeMarker = await browserState(page)
  const scheduleBeforeMarker = await projection()
  expect(await adminRequest(page, 'sync/memory/invalidate-question', { revisionId: markedRevision })).toEqual({ invalidated: 0 })
  await expect(await (await currentPack()).json()).toMatchObject({
    version: markedVersion, payload: expect.stringContaining(alternative), invalidQuestionRevisions: [markedRevision],
  })
  expect(serverState()).toEqual(journalBeforeMarker)

  await page.reload()
  await signIn(page)
  await openSection(page, 'Bài tập')
  await page.getByRole('link', { name: 'Tiếp tục Luyện lại', exact: true }).and(page.locator(`[href="${markedLink}"]`)).click()
  await expect(page.getByRole('status').filter({ hasText: 'Câu luyện lại đã vô hiệu.' })).toBeVisible()
  await expect(page.getByText('Câu giả ' + alternative, { exact: true })).toHaveCount(0)
  await expect(page.getByText('Câu giả ' + original, { exact: true })).toHaveCount(0)
  await expect(page.getByLabel('Câu trả lời tiếng Nhật')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Nộp', exact: true })).toHaveCount(0)
  expect(serverState()).toEqual(journalBeforeMarker)
  expect(await browserState(page)).toEqual(queueBeforeMarker)
  expect(await projection()).toEqual(scheduleBeforeMarker)
  await page.screenshot({ path: info.outputPath('p09-e04-saved-practice-invalidated.png'), fullPage: true })
  console.log('PASS E04-04 admin invalidation', JSON.stringify({
    activeVersion: markedVersion, invalidatedRevision: markedRevision,
    archivedSource: revision(original), journalUnchanged: true, pendingUnchanged: true, scheduleUnchanged: true,
  }))
})

test('admin JSON import previews without writing and requires separate draft confirmation and review', async ({ page }, info) => {
  const items: ContentEntry[] = JSON.parse(readFileSync(
    new URL('../../../packages/content/fixtures/p06-exercises.json', import.meta.url), 'utf8'))
  const cat = items.find(({ id }) => id === 'p04-fixture-vocab')!
  const question = cat.questions!.find(({ id }) => id === 'cat-from-vietnamese')!
  const entries = [{ ...cat, relatedIds: [], senses: cat.senses.filter(({ unitId }) => unitId === question.unitId),
    source: { ...cat.source, attribution: 'Dữ liệu TEST P09 trên staging · hoàn toàn giả' },
    questions: [{ ...question, prompt: '[TEST P09] ' + question.prompt }] }]
  const input = (text: string) => ({ name: 'p09-fixture.json', mimeType: 'application/json', buffer: Buffer.from(text) })
  const contentState = () => sql(`SELECT jsonb_build_object(
    'pointer', (SELECT to_jsonb(s) FROM htn_private.content_state s),
    'releases', (SELECT count(*) FROM public.content_release),
    'drafts', (SELECT count(*) FROM htn_private.content_draft));`)
  const releaseState = () => sql(`SELECT jsonb_build_object(
    'pointer', (SELECT to_jsonb(s) FROM htn_private.content_state s),
    'releases', (SELECT count(*) FROM public.content_release));`)
  const baseline = contentState()
  const publication = releaseState()
  const actions: string[] = []
  page.on('request', (request) => {
    if (request.url() === origin + '/api/v1/admin/content' && request.method() === 'POST') {
      actions.push(request.postDataJSON().action)
    }
  })
  await page.goto('/')
  await signIn(page, undefined, 'p09-content-admin@fixture.example.invalid')
  await page.getByRole('link', { name: 'Quản trị' }).click()
  await page.getByRole('button', { name: 'Kiểm tra quyền truy cập' }).click()
  const upload = page.getByLabel('Tệp học liệu JSON')
  const confirm = page.getByRole('button', { name: 'Xác nhận tạo bản nháp' })

  await upload.setInputFiles(input('{'))
  await expect(page.getByRole('status').filter({ hasText: 'Tệp không phải JSON hợp lệ.' })).toBeVisible()
  await upload.setInputFiles(input(JSON.stringify([{ ...entries[0], source: { ...entries[0].source, license: '' } }])))
  await expect(page.getByRole('status').filter({ hasText: 'Dữ liệu học liệu không hợp lệ' })).toBeVisible()
  await expect(confirm).toHaveCount(0)
  expect(actions).toEqual(['inspect'])
  expect(contentState()).toBe(baseline)

  await upload.setInputFiles(input(JSON.stringify(entries)))
  await expect(page.getByRole('list', { name: 'Thay đổi dự kiến' })).toBeVisible()
  await expect(page.getByText('1 mục hợp lệ', { exact: true })).toBeVisible()
  expect(contentState()).toBe(baseline)
  await page.screenshot({ path: info.outputPath('p09-admin-import-preview.png'), fullPage: true })
  await page.getByRole('button', { name: 'Hủy nhập' }).click()
  await expect(confirm).toHaveCount(0)
  expect(actions).toEqual(['inspect', 'preview'])
  expect(contentState()).toBe(baseline)

  await upload.setInputFiles(input(JSON.stringify(entries)))
  await confirm.click()
  const draft = page.getByRole('region', { name: 'Bản nháp học liệu' }).filter({ hasText: entries[0].source.attribution })
  await expect(draft.getByRole('heading', { name: 'Bản nháp cần duyệt' })).toBeVisible()
  await expect(draft.getByText(entries[0].questions[0].prompt)).toBeVisible()
  expect(actions).toEqual(['inspect', 'preview', 'preview', 'import', 'inspect'])
  expect(JSON.parse(sql(`SELECT jsonb_agg(jsonb_build_object('entries', entries, 'approved', approved_by IS NOT NULL))
    FROM htn_private.content_draft WHERE published_version IS NULL;`))).toEqual([{ entries, approved: false }])
  expect(releaseState()).toBe(publication)
  await page.screenshot({ path: info.outputPath('p09-admin-import-draft.png'), fullPage: true })

  await draft.getByRole('button', { name: 'Duyệt bản nháp' }).click()
  await expect(draft.getByRole('button', { name: 'Phát hành bản đã duyệt' })).toBeVisible()
  expect(actions).toEqual(['inspect', 'preview', 'preview', 'import', 'inspect', 'approve', 'inspect'])
  expect(releaseState()).toBe(publication)
})
