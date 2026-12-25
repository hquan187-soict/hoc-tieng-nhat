import { createHash } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { createServer } from 'vite'
import { fixturePack, fixtureReleaseRoute, fixtureReleaseStore } from '../local-preview/p14-release.ts'
import { makeFixtureRelease } from '../local-preview/p14-release-fixture.ts'
import { localReleaseConfig } from '../local-preview/vite.p14-release.config.ts'

test('local E08 reads multiple fixture packs and retains archive and replay across rollback', async ({ page }) => {
  const store = fixtureReleaseStore()
  const config = localReleaseConfig(store)
  const server = await createServer({ ...config, configFile: false, server: { ...config.server, port: 0 } })
  try {
    await server.listen()
    const address = server.httpServer!.address()
    if (!address || typeof address === 'string') throw new Error('Missing local browser fixture port')
    const origin = `http://127.0.0.1:${address.port}`
    const api = origin + fixtureReleaseRoute
    await page.route('**/*', (route) => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort())

    await page.goto(origin + '/local-preview/p14-release.html')
    const active = () => page.getByRole('status').filter({ hasText: 'Bản đang dùng' })
    await expect(active()).toHaveText('Bản đang dùng 1 · 2 pack')
    const baseline = await (await page.request.get(api + 'active')).json()
    const v2 = makeFixtureRelease(2)
    const preview = await store.preview(v2)
    expect(preview).toMatchObject({ entries: 201, sets: 1, packs: 2 })
    expect(await store.preview(v2)).toEqual(preview)

    const privatePack = makeFixtureRelease(2)
    const entry = JSON.parse(privatePack.packs[1].payload).entries[0]
    privatePack.packs[1] = fixturePack(2, [{ ...entry, visibility: 'private' }])
    privatePack.manifest.packs[1] = privatePack.packs[1]
    await expect(store.activate(privatePack, baseline.generation)).rejects.toThrow('INVALID_PACK_ENTRIES')
    const duplicate = makeFixtureRelease(2)
    duplicate.packs[1] = duplicate.packs[0]
    duplicate.manifest.packs[1] = duplicate.manifest.packs[0]
    await expect(store.activate(duplicate, baseline.generation)).rejects.toThrow('DUPLICATE_RELEASE_ID')
    const brokenPack = makeFixtureRelease(2)
    brokenPack.packs[1].sha256 = '0'.repeat(64)
    await expect(store.activate(brokenPack, baseline.generation)).rejects.toThrow('MANIFEST_MISMATCH')
    const brokenAudio = makeFixtureRelease(2)
    brokenAudio.media['test-tone'][0] = 0
    await expect(store.activate(brokenAudio, baseline.generation)).rejects.toThrow('MEDIA_MISMATCH')
    const noReview = makeFixtureRelease(2)
    noReview.manifest.sets[0].reviewSha256 = ''
    await expect(store.activate(noReview, baseline.generation)).rejects.toThrow('MOCK_REVIEW_REQUIRED')
    const missingEntry = makeFixtureRelease(2)
    const record = missingEntry.manifest.sets[0]
    record.draft.items[1].entryId = 'unknown-fixture-entry'
    record.reviewSha256 = createHash('sha256').update(JSON.stringify(record.draft)).digest('hex')
    await expect(store.activate(missingEntry, baseline.generation)).rejects.toThrow('INVALID_MOCK_ITEM')
    expect(await (await page.request.get(api + 'active')).json()).toEqual(baseline)
    expect((await page.request.get(api + '2')).status()).toBe(404)
    expect((await page.request.post(api + 'active')).status()).toBe(405)

    await page.getByLabel('Chế độ').selectOption('full')
    await page.getByRole('button', { name: 'Bắt đầu' }).click()
    const v2Active = await store.activate(v2, baseline.generation)
    const refresh = page.getByRole('button', { name: 'Tải lại bản fixture' })
    await refresh.click()
    await expect(active()).toHaveText('Bản đang dùng 2 · 2 pack')
    await expect(page.locator('[data-paper="p14-fixture-e08 · r1 · 1"]')).toBeVisible()
    const answer = async (label: string, submit = 'Lưu và tiếp tục') => {
      await page.getByRole('radio', { name: label, exact: true }).check()
      await page.getByRole('button', { name: submit, exact: true }).click()
    }
    await answer('Xanh')
    await answer('B')
    await answer('C')
    const audio = page.getByLabel('Bản thu câu nghe')
    await expect(audio).toHaveAttribute('src', fixtureReleaseRoute + '1/audio/test-tone')
    await audio.evaluate(async (element: HTMLAudioElement) => { await element.play(); element.pause() })
    const response = await page.request.get(api + '1/audio/test-tone')
    expect(createHash('sha256').update(await response.body()).digest('hex')).toBe(makeFixtureRelease(1).manifest.tracks[0].sha256)
    await answer('A', 'Nộp bài')
    await expect(page.getByText('3/4 câu đúng', { exact: true })).toBeVisible()

    await page.getByRole('button', { name: 'Chọn đề khác' }).click()
    await page.getByLabel('Chế độ').selectOption('skill')
    await page.getByRole('button', { name: 'Bắt đầu' }).click()
    await expect(page.locator('[data-paper="p14-fixture-e08 · r2 · 2"]')).toBeVisible()
    await answer('Đỏ', 'Nộp bài')
    await expect(page.getByText('1/1 câu đúng', { exact: true })).toBeVisible()
    expect(store.rollback(v2Active.generation).version).toBe(1)
    await page.reload()
    await expect(active()).toHaveText('Bản đang dùng 1 · 2 pack')
    await page.getByRole('button', { name: 'Mở p14-fixture-e08 · r2 · Bản 2' }).click()
    const archived = page.getByRole('article', { name: 'Đề lưu trữ' })
    await expect(archived.getByText('Rubric fixture bản 2.')).toBeVisible()
    await expect(archived.getByText('https://fixtures.example.invalid/p14/e08-r2', { exact: false })).toBeVisible()

    const v3 = await store.activate(makeFixtureRelease(3), store.read()!.generation)
    expect(v3.version).toBe(3)
    expect(store.correct(1, 'p14-fixture-e08', 'recall')).toBe(true)
    expect(store.correct(1, 'p14-fixture-e08', 'recall')).toBe(false)
    await refresh.click()
    const history = page.getByRole('region', { name: 'Lịch sử fixture' })
    await expect(history.getByText('Từ vựng / gọi nhớ: 1/1 đúng độc lập')).toBeVisible()
    await expect(history.getByText('Ngữ pháp: 1/1 đúng độc lập')).toBeVisible()
    await expect(history.getByText('4 lượt đã ghi', { exact: false })).toBeVisible()
    await page.getByRole('button', { name: 'Mở p14-fixture-e08 · r1 · Bản 1' }).click()
    await expect(archived.getByText('P14 fixture · Từ vựng · Xanh')).toBeVisible()
    await expect(archived.getByText('Rubric fixture bản 1. · Đã đính chính, không tính điểm.')).toBeVisible()
    expect(store.rollback(store.read()!.generation).version).toBe(1)
    await expect(store.activate(v2, store.read()!.generation)).rejects.toThrow('RELEASE_CONFLICT')
    await refresh.click()
    await expect(active()).toHaveText('Bản đang dùng 1 · 2 pack')
    await expect(history.getByText('Từ vựng / gọi nhớ: 1/1 đúng độc lập')).toBeVisible()
  } finally {
    await server.close()
  }
})
