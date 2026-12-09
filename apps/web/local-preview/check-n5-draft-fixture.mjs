import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from '@playwright/test'
import { draftApprovedDatabase, draftApprovedLabel, draftFixtureDatabase, draftFixtureLabel, makeDraftFixture, validateDraftFixture } from './n5-draft-store.mjs'
import { makeApprovedDraft, validateApprovedDraft } from './n5-approved-draft.mjs'

const args = process.argv.slice(2)
assert.ok(args.length === 0 || (args.length === 1 && args[0] === '--approved-40'))
const approved = args[0] === '--approved-40'
const database = approved ? draftApprovedDatabase : draftFixtureDatabase
const label = approved ? draftApprovedLabel : draftFixtureLabel
const mode = approved ? 'N5-CAND r1' : 'fixture'
const origin = 'http://127.0.0.1:' + (approved ? 51955 : 51954)
const route = origin + '/preview/n5-draft-' + (approved ? 'approved' : 'fixture')
const web = new URL('../', import.meta.url)
const evidence = new URL('../../../build/p14/', import.meta.url)
const batch = approved ? makeApprovedDraft() : makeDraftFixture()
const validate = approved ? candidate => validateApprovedDraft(candidate, batch) : validateDraftFixture
validate(batch)

const invalidFixtures = [
  rows => { delete rows[0].source.attribution },
  rows => { rows[0].sha256 = '0'.repeat(64) },
  rows => { rows[1].id = rows[0].id },
]
for (const mutate of invalidFixtures) {
  const changed = structuredClone(batch)
  mutate(changed.rows)
  assert.throws(() => validate(changed))
}
console.log('PASS ' + mode + ' preflight: 30 vocabulary + 10 kanji, missing source, changed digest and duplicate ID are rejected.')

function docker(args, input) {
  return execFileSync('docker', args, { input, encoding: 'utf8', timeout: 10000, stdio: ['pipe', 'pipe', 'pipe'] }).trim()
}

const endpoint = process.env.DOCKER_HOST ?? docker(['context', 'inspect', '--format', '{{(index .Endpoints "docker").Host}}'])
assert.ok(endpoint.startsWith('unix://'), 'Expected a local Docker socket')
const name = 'htn-p14-n5-ui-' + randomBytes(5).toString('hex')
const container = docker(['run', '--detach', '--rm', '--pull=never', '--network', 'none', '--name', name,
  '--label', label + '=1', '--tmpfs', '/var/lib/postgresql/data:rw,size=256m',
  '--env', 'POSTGRES_HOST_AUTH_METHOD=trust', '--env', 'POSTGRES_DB=' + database,
  'postgres:16-alpine', '-c', 'listen_addresses=127.0.0.1'])

let server
let browser
let serverExit
try {
  let ready = false
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      docker(['exec', container, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres', '-d', database])
      ready = true
      break
    } catch {
      await wait(250)
    }
  }
  assert.ok(ready, 'Disposable PostgreSQL did not start')
  const admin = randomBytes(32).toString('hex')
  const limited = randomBytes(32).toString('hex')
  const env = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG', 'DOCKER_HOST', 'DOCKER_CONTEXT']
    .filter(name => process.env[name] !== undefined).map(name => [name, process.env[name]]))
  if (approved) env.HTN_N5_DRAFT_APPROVED = '54771e3'
  let output = ''
  server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--config',
    'local-preview/vite.n5-draft.config.mjs', '--configLoader', 'native'], {
    cwd: web,
    env: { ...env, HTN_N5_DRAFT_TEST_DB: container, HTN_N5_DRAFT_TEST_AAL2: admin, HTN_N5_DRAFT_TEST_AAL1: limited },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  serverExit = once(server, 'exit')
  server.stdout.on('data', chunk => { output += chunk })
  server.stderr.on('data', chunk => { output += chunk })
  // Readiness is based on this process, never a listener that was already on the port.
  for (let attempt = 0; !output.includes('Local:') && server.exitCode === null && attempt < 60; attempt++) await wait(200)
  assert.ok(output.includes('Local:') && server.exitCode === null, output)
  assert.equal((await fetch(route)).status, 401)
  const headers = value => ({ Cookie: 'htn_n5_fixture_session=' + value })
  assert.equal((await fetch(route, { headers: headers(limited) })).status, 403)
  assert.equal((await fetch(route, { method: 'POST', headers: {
    ...headers(limited), Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded',
  }, body: new URLSearchParams({ action: 'save', digest: batch.id }) })).status, 403)
  assert.equal((await fetch(route, { method: 'POST', headers: {
    ...headers(admin), Origin: 'http://127.0.0.1:51953', 'Content-Type': 'application/x-www-form-urlencoded',
  }, body: new URLSearchParams({ action: 'save', digest: batch.id }) })).status, 403)
  assert.equal((await fetch(route, { method: 'POST', headers: {
    ...headers(admin), Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded',
  }, body: new URLSearchParams({ action: 'save', digest: batch.id }) })).status, 409)
  console.log('PASS server checks: anonymous 401, fixture AAL1 and another origin 403, save without confirmation 409.')

  const sql = statement => docker(['exec', '-i', container, 'psql', '-XqAt', '-v', 'ON_ERROR_STOP=1',
    '-U', 'postgres', '-d', database], statement)
  const count = () => Number(sql('SELECT count(*) FROM draft_item;'))
  assert.equal(count(), 0)
  browser = await chromium.launch()
  const profile = await browser.newContext({ viewport: { width: 320, height: 850 } })
  await profile.addCookies([{ name: 'htn_n5_fixture_session', value: admin, url: origin, httpOnly: true, sameSite: 'Strict' }])
  const page = await profile.newPage()
  const network = []
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
  page.on('request', request => network.push(request.url()))
  assert.equal((await page.goto(route)).status(), 200)
  for (const attempt of [1, 2]) {
    await page.getByRole('button', { name: 'Xem trước ' + mode }).click()
    assert.equal(await page.getByRole('heading', { name: 'Xem trước lô ' + mode }).count(), 1)
    assert.deepEqual(await page.locator('[data-draft-item]').evaluateAll(items => items.map(item => item.dataset.draftItem)), batch.rows.map(row => row.id))
    assert.equal(await page.locator('input[name=digest]').inputValue(), batch.id)
    assert.equal(count(), 0, 'Preview ' + attempt + ' modified the database')
    await page.getByRole('link', { name: 'Hủy xem trước' }).click()
    assert.equal(count(), 0)
  }
  console.log('PASS two identical browser previews and cancel: 40/40 ' + mode + ' rows, zero stored rows.')

  if (!approved) {
    sql("ALTER TABLE draft_item ADD CONSTRAINT fixture_simulated_failure CHECK (id <> 'N5-FIXTURE-K10/r1');")
    await page.getByRole('button', { name: 'Xem trước fixture' }).click()
    await page.getByRole('button', { name: 'Xác nhận tạo nháp' }).click()
    assert.match(await page.getByRole('status').innerText(), /Chưa lưu được/)
    assert.equal(count(), 0)
    sql('ALTER TABLE draft_item DROP CONSTRAINT fixture_simulated_failure;')
    console.log('PASS simulated write failure rolls back the complete fixture batch.')
  }

  for (const attempt of [1, 2]) {
    await page.getByRole('button', { name: 'Xem trước ' + mode }).click()
    await page.getByRole('button', { name: 'Xác nhận tạo nháp' }).click()
    await page.reload()
    assert.equal(await page.getByRole('heading', { name: 'Bản nháp ' + mode }).count(), 1)
    assert.equal(await page.locator('.digest').innerText(), batch.id)
    assert.equal(await page.locator('[data-draft-item]').count(), 40)
    assert.equal(count(), 40)
    const stored = JSON.parse(sql("SELECT json_agg(item ORDER BY id) FROM draft_item;"))
      .sort((a, b) => b.kind.localeCompare(a.kind) || a.id.localeCompare(b.id))
    assert.deepEqual(stored, batch.rows, 'Source metadata changed on save ' + attempt)
    validate({ id: batch.id, rows: stored })
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  assert.ok(network.every(url => new URL(url).origin === origin))
  await page.getByText('Nguồn ' + mode, { exact: true }).click()
  const credit = await page.locator('.source-list').innerText()
  for (const { source } of [batch.rows[0], batch.rows[30]]) {
    for (const item of [source.url, source.version, source.fileSha256]) assert.ok(credit.includes(item), item)
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  mkdirSync(evidence, { recursive: true })
  const imagePrefix = approved ? 'n5-draft-approved' : 'n5-draft-fixture'
  await page.screenshot({ path: fileURLToPath(new URL(imagePrefix + '-320.png', evidence)) })
  await page.setViewportSize({ width: 1280, height: 850 })
  await page.screenshot({ path: fileURLToPath(new URL(imagePrefix + '-1280.png', evidence)) })
  await profile.close()
  console.log('PASS save, reload, and repeat: same draft ID, 40 exact ' + mode + ' records including sources and recomputed digests.')
} finally {
  try {
    if (browser) await browser.close()
  } finally {
    try {
      if (server?.exitCode === null) {
        server.kill('SIGTERM')
        await serverExit
      }
    } finally {
      docker(['stop', '--time', '5', container])
      assert.equal(docker(['ps', '-aq', '--filter', 'id=' + container]), '')
      console.log('PASS cleanup: fixture server stopped and disposable database removed.')
    }
  }
}
