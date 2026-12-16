import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { validateImport } from '@htn/content'
import { afterEach, expect, test, vi } from 'vitest'
import { contentLogin, loadPack } from './content'
import type { OwnerSession } from './auth'

afterEach(() => vi.unstubAllGlobals())

test('guest gets a sign-in prompt before any pack request', async () => {
  const request = vi.fn()
  vi.stubGlobal('fetch', request)
  await expect(loadPack(undefined)).rejects.toThrow(contentLogin)
  expect(request).not.toHaveBeenCalled()
})

test('current and archived packs use the supplied owner session and verify the fixture', async () => {
  const owner: OwnerSession = { ownerId: crypto.randomUUID(), access: 'owner', accessToken: crypto.randomUUID() }
  const { entries } = validateImport(JSON.parse(readFileSync(
    new URL('../../../packages/content/fixtures/release-1.json', import.meta.url), 'utf8')))
  const paths: string[] = []
  vi.stubGlobal('window', { location: { hostname: '127.0.0.1' } })
  vi.stubGlobal('fetch', async (url: URL, init: RequestInit) => {
    expect(url.origin).toBe('http://127.0.0.1:8787')
    expect(init.redirect).toBe('error')
    expect(init.cache).toBe('no-store')
    expect(new Headers(init.headers).get('Authorization') === 'Bearer ' + owner.accessToken).toBe(true)
    paths.push(url.pathname)
    const version = paths.length === 1 ? 3 : 2
    const payload = JSON.stringify({ schemaVersion: 1, version, entries })
    return Response.json({ schemaVersion: 1, generation: 3, version, payload, bytes: Buffer.byteLength(payload),
      sha256: createHash('sha256').update(payload).digest('hex') })
  })
  expect((await loadPack(owner))?.version).toBe(3)
  expect((await loadPack(owner, 2))?.version).toBe(2)
  expect(paths).toEqual(['/api/v1/content', '/api/v1/content/2'])
})
