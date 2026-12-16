// Run via scripts/check_p15_owner.py. Only the fixture Auth endpoint accepts these dummy inputs.
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { createServer } from 'vite'

const [version, count, digest] = process.argv.slice(2)
const site = 'http://127.0.0.1:5173'
const worker = 'http://127.0.0.1:8787'
const server = await createServer({ envFile: false, logLevel: 'error',
  server: { host: '127.0.0.1', port: 5173, strictPort: true, hmr: false } })
await server.listen()
let browser
try {
  browser = await chromium.launch()
  const page = await browser.newPage()
  page.setDefaultTimeout(12000)
  const errors = []
  const reads = []
  page.on('pageerror', () => errors.push('page'))
  page.on('response', response => {
    const url = new URL(response.url())
    if (url.origin !== worker || response.request().method() === 'OPTIONS') return
    if (response.status() >= 400) errors.push([url.pathname, response.status()])
    if (url.pathname.startsWith('/api/v1/content')) reads.push(url.pathname)
  })
  await page.route('**/*', route => [site, worker].includes(new URL(route.request().url()).origin)
    ? route.continue() : route.abort())
  await page.goto(site + '/kham-pha')
  await page.getByText('Đăng nhập để tải học liệu.', { exact: true }).waitFor()
  assert.equal(reads.length, 0)
  await page.goto(site + '/ca-nhan')
  const input = { email: 'owner@example.invalid', password: 'fixtureonly' }
  await page.locator('input[name=email]').fill(input.email)
  await page.locator('input[name=password]').fill(input.password)
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
  await page.getByRole('button', { name: 'Đăng xuất', exact: true }).waitFor()
  await page.getByRole('link', { name: 'Khám phá', exact: true }).first().click()
  await page.getByText(`Bản ${version} · ${count} kết quả`, { exact: true }).waitFor()
  assert.ok(reads.includes('/api/v1/content'))
  console.log('Web UI: guest prompt, fixture login, verified current pack and result count')
  // Separate browser probe. P11 on web plays bundled files, not this Worker playlist.
  const clips = await page.evaluate(async ({ input, version, digest }) => {
    const { accountRequest, apiOrigin, readSession } = await import('/src/auth.ts')
    const { loadPack } = await import('/src/content.ts')
    const session = readSession(await accountRequest('auth/login', undefined, input))
    const pack = await loadPack(session, Number(version))
    const envelope = await accountRequest('content', session)
    if (pack.version !== Number(version) || envelope.sha256 !== digest) throw Error('pack mismatch')
    const manifest = await accountRequest('content/audio', session)
    const results = []
    for (const clip of manifest.clips) {
      const response = await fetch(apiOrigin() + '/api/v1/content/audio/' + encodeURIComponent(clip.id), {
        headers: { Authorization: 'Bearer ' + session.accessToken }, cache: 'no-store', redirect: 'error',
      })
      const data = await response.arrayBuffer()
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)),
        byte => byte.toString(16).padStart(2, '0')).join('')
      if (response.status !== 200 || response.headers.get('content-type') !== 'audio/wav' ||
        data.byteLength !== clip.bytes || hash !== clip.sha256) throw Error('clip mismatch')
      results.push([clip.id, data.byteLength, hash])
    }
    return results
  }, { input, version, digest })
  assert.deepEqual(clips.map(clip => clip[0]), ['sample-ja', 'sample-vi'])
  assert.deepEqual(errors, [])
  console.log('Browser probe: versioned pack, manifest, WAV bytes/SHA-256', clips)
} finally {
  await browser?.close()
  await server.close()
}
