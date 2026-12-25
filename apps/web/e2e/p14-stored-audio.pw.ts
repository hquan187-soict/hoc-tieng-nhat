import { createHash } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { createServer } from 'vite'
import { fixtureReleaseRoute, fixtureReleaseStore } from '../local-preview/p14-release.ts'
import { makeFixtureRelease, makeWorkerFixtureRelease } from '../local-preview/p14-release-fixture.ts'
import { localReleaseConfig } from '../local-preview/vite.p14-release.config.ts'

test.use({ serviceWorkers: 'block' })

test('P14 opens the active synthetic WAV from IndexedDB in a new page after shell load', async ({ context }) => {
  const store = fixtureReleaseStore()
  const config = localReleaseConfig(store)
  const server = await createServer({ ...config, configFile: false, server: { ...config.server, port: 0 } })
  try {
    await server.listen()
    const address = server.httpServer!.address()
    if (!address || typeof address === 'string') throw new Error('Missing local fixture port')
    const origin = 'http://127.0.0.1:' + address.port
    const url = origin + '/local-preview/p14-release.html?stored'
    const requests: string[] = []
    let block = false
    await context.route('**/*', route => {
      const target = new URL(route.request().url())
      if (target.origin !== origin) return route.abort()
      if (target.pathname.startsWith(fixtureReleaseRoute)) {
        requests.push(target.pathname.slice(fixtureReleaseRoute.length))
        if (block) return route.abort()
      }
      return route.continue()
    })
    async function openOffline() {
      expect(context.pages()).toHaveLength(0)
      block = true
      requests.length = 0
      const fresh = await context.newPage()
      await fresh.goto(url)
      const open = fresh.getByRole('button', { name: 'Mở từ kho' })
      await expect(open).toBeVisible()
      await context.setOffline(true)
      await open.click()
      return fresh
    }

    const setup = await context.newPage()
    await setup.goto(url)
    const snapshot = setup.getByRole('button', { name: 'Lưu đề đang dùng' })
    const download = setup.getByRole('button', { name: 'Tải bản thu' })
    await snapshot.click()
    await expect(setup.getByRole('alert')).toHaveText('Thiếu bản thu test-tone · bản 1')
    await download.click()
    await expect(setup.getByRole('status')).toHaveText('Bản 1 · 2 pack · test-tone')

    // Same track name, different bytes. Version 1 must not satisfy a version 2 read.
    const candidate = makeFixtureRelease(2)
    const { manifest } = makeWorkerFixtureRelease(2)
    expect(manifest.schemaVersion).toBe(2)
    expect(manifest.packs.map(p => p.sha256)).toEqual(candidate.packs.map(p => p.sha256))
    expect(manifest.packs).toHaveLength(2)
    const [track] = manifest.tracks
    expect(track.id).toBe('test-tone')
    expect(track.sha256).not.toBe(makeFixtureRelease(1).manifest.tracks[0].sha256)
    const active = await store.activate(candidate, store.read()!.generation)
    expect(active).toMatchObject({ version: 2, packCount: 2, tracks: [{ id: track.id, sha256: track.sha256 }] })
    await snapshot.click()
    await expect(setup.getByRole('alert')).toHaveText('Thiếu bản thu test-tone · bản 2')
    await expect(setup.getByRole('button', { name: 'Bắt đầu' })).toHaveCount(0)
    await setup.close()
    expect(requests).toEqual(['active', '1/audio/test-tone', 'active'])

    const missing = await openOffline()
    await expect(missing.getByRole('alert')).toHaveText('Thiếu bản thu test-tone · bản 2')
    await expect(missing.locator('audio')).toHaveCount(0)
    expect(requests).toEqual([])
    await missing.close()

    await context.setOffline(false)
    block = false
    const loader = await context.newPage()
    await loader.goto(url)
    await loader.getByRole('button', { name: 'Tải bản thu' }).click()
    await expect(loader.getByRole('status')).toHaveText('Bản 2 · 2 pack · test-tone')
    await loader.close()
    expect(requests).toEqual(['2/audio/test-tone'])

    const fresh = await openOffline()
    await expect(fresh.getByRole('status')).toHaveText('Bản 2 · 2 pack · test-tone')
    await fresh.getByLabel('Chế độ').selectOption('skill')
    await fresh.getByRole('combobox', { name: 'Kỹ năng', exact: true }).selectOption('listening')
    await fresh.getByRole('button', { name: 'Bắt đầu' }).click()
    await expect(fresh.locator('[data-paper="p14-fixture-e08 · r2 · 2"]')).toBeVisible()
    const audio = fresh.getByLabel('Bản thu câu nghe')
    await expect(audio).toHaveAttribute('src', /^blob:/)
    const played = await audio.evaluate(async (el: HTMLAudioElement) => {
      const bytes = await (await fetch(el.src)).arrayBuffer()
      el.muted = true
      const ended = new Promise<void>((resolve, reject) => {
        el.onended = () => resolve()
        el.onerror = () => reject(new Error('Audio error'))
      })
      await el.play()
      await ended
      return { data: Array.from(new Uint8Array(bytes)), ended: el.ended, time: el.currentTime,
        duration: el.duration, offline: !navigator.onLine }
    })
    expect(played.offline && played.ended).toBe(true)
    expect(played.time).toBeCloseTo(0.25, 3)
    expect(played.time).toBeCloseTo(played.duration, 3)
    expect(played.data).toHaveLength(track.bytes)
    expect(Buffer.from(played.data).equals(Buffer.from(candidate.media[track.id]))).toBe(true)
    expect(createHash('sha256').update(Buffer.from(played.data)).digest('hex')).toBe(track.sha256)
    expect(requests).toEqual([])
    console.log('P14 fresh page, v2/r2, 2 packs, test-tone, missing before download, offline after shell,',
      track.bytes, track.sha256, 'ended', played.time, 'fixture requests', requests.length)
  } finally {
    await server.close()
  }
})
