import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { connectFixture, openOwnerSection, ownerId } from './local-fixture'

test('flip, read Japanese and record all four keyboard ratings', async ({ page }) => {
  await connectFixture(page)
  const fixture = JSON.parse(readFileSync('../ios/HTN/OfflineFixture/catalog.json', 'utf8'))
  await page.route('**/api/v1/content', route => route.fulfill({ json: fixture, headers: { 'Access-Control-Allow-Origin': '*' } }))
  await page.route('**/api/v1/sync/**', route => route.abort())
  await page.addInitScript(() => {
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: class { constructor(public text: string) {} } })
    Object.defineProperty(window, 'speechSynthesis', { value: {
      getVoices: () => [{ localService: true, lang: 'ja-JP' }], cancel() {},
      speak: (u: SpeechSynthesisUtterance) => { document.body.dataset.spoken = u.text },
    } })
  })
  await openOwnerSection(page, 'Ôn tập')
  await page.getByRole('link', { name: /^Ôn thẻ đến hạn/ }).click()
  const speaker = page.getByRole('button', { name: 'Nghe tiếng Nhật' })
  await speaker.click()
  await expect(page.locator('body')).toHaveAttribute('data-spoken', '架空猫')
  for (const rating of [1, 2, 3, 4]) {
    await expect(page.locator('.front[aria-hidden=false]')).toBeVisible()
    if (rating === 1) await page.locator('.front[aria-hidden=false]').click()
    else await page.keyboard.press('Space')
    await expect(page.locator('.grades button')).toHaveCount(4)
    if (rating === 1) {
      await speaker.click()
      await expect(page.locator('body')).toHaveAttribute('data-spoken', 'かくうねこ。「架空猫」はどういう意味ですか。')
    }
    await page.keyboard.press(String(rating))
  }
  await expect(page.getByText('4 thẻ · Nhớ 75%')).toBeVisible()
  const stored = await page.evaluate(id => new Promise<number[]>(resolve => {
    const db = indexedDB.open('htn-review-sync')
    db.onsuccess = () => {
      const request = db.result.transaction('accounts').objectStore('accounts').get(id)
      request.onsuccess = () => resolve(request.result.pending.map(({ event }) => event.rating))
    }
  }), ownerId)
  expect(stored).toEqual([1, 2, 3, 4])
})
