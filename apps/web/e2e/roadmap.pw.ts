import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { connectCourse } from './course-fixture'
import { openOwnerSection, openSection, ownerId } from './local-fixture'

async function open(page: Page, options?: Parameters<typeof connectCourse>[1]) {
  await connectCourse(page, options)
  await openOwnerSection(page, 'Trang chủ')
}

async function inspect(page: Page, info: TestInfo, name: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), name + ' overflow').toBe(0)
  const small = await page.locator('button:visible, nav a:visible, .button:visible, .primary:visible').evaluateAll((nodes) =>
    nodes.filter((node) => node.getBoundingClientRect().height < 43.5).map((node) => node.textContent))
  expect(small, name + ' small targets').toEqual([])
  await page.screenshot({ path: info.outputPath(name + '.png'), fullPage: true })
}

for (const [width, height] of [[360, 740], [390, 844], [1280, 800]])
  for (const colorScheme of ['light', 'dark'] as const)
    test(`jumps N5 14 → N4 26 → back at ${width}px ${colorScheme}`, async ({ page }, info) => {
      await page.setViewportSize({ width, height })
      await page.emulateMedia({ colorScheme })
      await open(page)
      const start = page.getByRole('link', { name: 'Học bài 13', exact: true })
      await expect(start).toBeVisible()
      await expect(start).toBeInViewport({ ratio: 1 })
      if (width === 1280) {
        for (const ticket of await page.locator('.ticket').all()) await expect(ticket).toBeInViewport({ ratio: 1 })
      }

      await openSection(page, 'Lộ trình')
      await page.getByRole('link', { name: /^Bài 14, Nhờ vả/ }).click()
      await expect(page.getByRole('heading', { name: 'Nhờ vả' })).toBeVisible()
      await inspect(page, info, 'lesson')
      await page.getByRole('button', { name: 'Học bài này' }).click()
      await expect(page).toHaveURL(/\/on-tap\?bai=14$/)
      await openSection(page, 'Trang chủ')
      await expect(page.getByText('Bạn đang ở N5, bài 14')).toBeVisible()

      await page.getByRole('link', { name: 'Đổi bài khác' }).click()
      await page.getByRole('navigation', { name: 'Chọn tuyến' }).getByRole('link', { name: /N4/ }).click()
      await inspect(page, info, 'roadmap')
      await page.getByRole('link', { name: /^Bài 26, / }).click()
      await page.getByRole('button', { name: 'Học bài này' }).click()
      await expect(page).toHaveURL(/\/on-tap\?bai=26$/)
      await openSection(page, 'Trang chủ')
      await expect(page.getByText('Bạn đang ở N4, bài 26')).toBeVisible()
      await expect(page.getByText('Đang giữ chỗ ở N5 bài 14')).toBeVisible()
      await inspect(page, info, 'home')
      await page.getByRole('button', { name: 'Quay lại bài 14' }).click()
      await expect(page.getByText('Bạn đang ở N5, bài 14')).toBeVisible()
      await expect(page.getByText('Đang giữ chỗ')).toHaveCount(0)
    })

test('the whole jump works from the keyboard', async ({ page }) => {
  await open(page)
  await expect(page.getByRole('link', { name: 'Đổi bài khác' })).toBeVisible()
  async function press(name: string | RegExp) {
    const target = page.getByRole('main').getByRole(String(name).startsWith('Học bài') ? 'button' : 'link', { name })
    await expect(target).toBeVisible()
    for (let i = 0; i < 80 && !await target.evaluate((node) => node === document.activeElement); i++) await page.keyboard.press('Tab')
    await expect(target).toBeFocused()
    expect(await target.evaluate((node) => getComputedStyle(node).outlineStyle)).toBe('solid')
    await page.keyboard.press('Enter')
  }
  await press('Đổi bài khác')
  await press(/^N4/)
  await press(/^Bài 26, /)
  await press('Học bài này')
  await expect(page).toHaveURL(/\/on-tap\?bai=26$/)
})

test('one part of a lesson can be learned on its own', async ({ page }) => {
  await open(page)
  await page.getByRole('link', { name: 'Đổi bài khác' }).click()
  await page.getByRole('link', { name: /^Bài 14, / }).click()
  await page.getByRole('link', { name: /^\d? ?Ngữ pháp/ }).click()
  await page.getByRole('button', { name: 'Chỉ học ngữ pháp' }).click()
  await expect(page).toHaveURL(/\/on-tap\?bai=14&loai=ngu-phap$/)
  await expect(page.getByText('Thẻ 1 / 1')).toBeVisible()
})

test('content without lessons still leads to the cards', async ({ page }) => {
  await open(page, { course: false })
  await expect(page.getByRole('heading', { name: 'Học liệu chưa chia bài' })).toBeVisible()
  await page.getByRole('main').getByRole('link', { name: 'Ôn tập' }).click()
  await page.getByRole('link', { name: /^Ôn thẻ/ }).click()
  await expect(page.locator('.front[aria-hidden=false]')).toBeVisible()
})

test('nothing moves when the system asks for less motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await open(page)
  await expect(page.getByRole('link', { name: 'Học bài 13' })).toBeVisible()
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0)
})

async function grade(page: Page, rating: number) {
  await expect(page.locator('.front[aria-hidden=false]')).toBeVisible()
  await page.keyboard.press('Space')
  await expect(page.locator('.grades button')).toHaveCount(4)
  await page.keyboard.press(String(rating))
}

test('new words count towards the lesson and survive a reload', async ({ page }, info) => {
  await open(page)
  await page.getByRole('link', { name: 'Đổi bài khác' }).click()
  await page.getByRole('link', { name: /^Bài 14, / }).click()
  await page.getByRole('button', { name: 'Học bài này' }).click()
  await expect(page.getByText('Thẻ 1 / 8')).toBeVisible()
  await inspect(page, info, 'card-front')
  for (const word of ['例14-1', '例14-2', '例14-3']) {
    await expect(page.locator('.front strong small')).toHaveText(word)
    await grade(page, 3)
  }
  await expect(page.getByText('Thẻ 4 / 8')).toBeVisible()
  await page.keyboard.press('Space')
  await inspect(page, info, 'card-back')
  await openOwnerSection(page, 'Trang chủ')
  await expect(page.getByRole('link', { name: /Từ mới bài 14/ })).toContainText('3/5')
  await expect(page.getByRole('link', { name: 'Học tiếp bài 14' })).toBeVisible()
  await page.getByRole('link', { name: 'Đổi bài khác' }).click()
  await expect(page.getByRole('link', { name: 'Bài 14, Nhờ vả, đang học, 13%' })).toBeVisible()
  await openSection(page, 'Ôn tập')
  await inspect(page, info, 'review')
  await page.getByRole('link', { name: 'Học tiếp bài 14' }).click()
  await expect(page.locator('.front strong small')).toHaveText('例14-4')
})

test('a good quick check offers to mark the lesson, and saying yes moves on', async ({ page }, info) => {
  await open(page)
  await page.getByRole('link', { name: 'Đổi bài khác' }).click()
  await page.getByRole('link', { name: /^Bài 13, / }).click()
  await page.getByRole('link', { name: 'Kiểm tra nhanh 10 câu' }).click()
  for (let i = 0; i < 10; i++) {
    await expect(page.getByText(`Thẻ ${i + 1} / 10`)).toBeVisible()
    await grade(page, i < 2 ? 1 : 3)
  }
  await expect(page.getByText('Bạn nhớ 8/10. Đánh dấu cả bài 13 là đã biết?')).toBeVisible()
  await inspect(page, info, 'check')
  await page.getByRole('button', { name: 'Đánh dấu đã biết' }).click()
  await expect(page.getByRole('link', { name: 'Học tiếp bài 14' })).toBeVisible()
  await page.getByRole('link', { name: 'Về trang chủ' }).click()
  await expect(page.getByText('Bạn đang ở N5, bài 14')).toBeVisible()
  await openSection(page, 'Lộ trình')
  await expect(page.getByRole('link', { name: 'Bài 13, Điều mình muốn, đã xong' })).toBeVisible()
  const modes = await page.evaluate(id => new Promise<string[]>(resolve => {
    const db = indexedDB.open('htn-review-sync')
    db.onsuccess = () => {
      const request = db.result.transaction('accounts').objectStore('accounts').get(id)
      request.onsuccess = () => resolve(request.result.pending.map(({ event }: { event: { mode: string } }) => event.mode))
    }
  }), ownerId)
  expect(modes).toEqual(Array(10).fill('recall'))
})

test('a quick check elsewhere keeps the place until the learner chooses to move', async ({ page }) => {
  await open(page)
  await openSection(page, 'Lộ trình')
  await page.getByRole('link', { name: /^N4/ }).click()
  await page.getByRole('link', { name: /^Bài 26, / }).click()
  await page.getByRole('link', { name: 'Kiểm tra nhanh 10 câu' }).click()
  for (let i = 0; i < 10; i++) {
    await expect(page.getByText(`Thẻ ${i + 1} / 10`)).toBeVisible()
    await grade(page, i < 5 ? 1 : 3)
  }
  await expect(page.getByText('Bạn nhớ 5/10.')).toBeVisible()
  await openSection(page, 'Trang chủ')
  await expect(page.getByText('Bạn đang ở N5, bài 13')).toBeVisible()
  await page.goBack()
  await openSection(page, 'Lộ trình')
  await page.getByRole('link', { name: /^N4/ }).click()
  await page.getByRole('link', { name: /^Bài 26, / }).click()
  await page.getByRole('link', { name: 'Kiểm tra nhanh 10 câu' }).click()
  for (let i = 0; i < 10; i++) {
    await expect(page.getByText(`Thẻ ${i + 1} / 10`)).toBeVisible()
    await grade(page, 3)
  }
  await page.getByRole('button', { name: 'Để tôi học bài này' }).click()
  await expect(page.getByText(/^Thẻ 1 \/ \d+$/)).toBeVisible()
  await openSection(page, 'Trang chủ')
  await expect(page.getByText('Bạn đang ở N4, bài 26')).toBeVisible()
  await expect(page.getByText('Đang giữ chỗ ở N5 bài 13', { exact: false })).toBeVisible()
})

test('a lesson number that does not exist leads back to the roadmap', async ({ page }) => {
  await open(page)
  await expect(page.getByRole('link', { name: 'Học bài 13' })).toBeVisible()
  await page.evaluate(() => { history.pushState(null, '', '/on-tap?bai=999'); dispatchEvent(new PopStateEvent('popstate')) })
  await expect(page.getByText('Không có bài này.')).toBeVisible()
})

const screens = ['/', '/lo-trinh', '/lo-trinh/0', '/lo-trinh/14', '/lo-trinh/14?phan=kanji', '/lo-trinh/14?phan=ngu-phap', '/lo-trinh/14?phan=nghe', '/on-tap', '/hoc', '/hoc/ky-nang', '/hoc/ky-nang?ky-nang=nghe', '/luyen-jlpt', '/kham-pha',
  '/kham-pha/course-14-1', '/ghi-chu', '/bo-the', '/thong-ke', '/lich-hoc', '/ca-nhan', '/lien-he', '/trang-thai']

for (const [width, height] of [[360, 740], [1280, 800]])
  for (const colorScheme of ['light', 'dark'] as const)
    test(`every screen fits and has at most one primary action at ${width}px ${colorScheme}`, async ({ page }, info) => {
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      page.on('console', (message) => {
        if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text())
      })
      await page.setViewportSize({ width, height })
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await open(page)
      await expect(page.getByRole('link', { name: 'Học bài 13' })).toBeVisible()
      for (const path of screens) {
        await page.evaluate((to) => { history.pushState(null, '', to); dispatchEvent(new PopStateEvent('popstate')) }, path)
        await expect(page.locator('h1')).toHaveCount(1)
        await expect(page.getByText(/^Đang tải/)).toHaveCount(0)
        expect.soft(await page.locator('.primary:visible').count(), path + ' primary actions').toBeLessThanOrEqual(1)
        expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), path + ' overflow').toBe(0)
        const low = await page.locator('button:visible, nav a:visible').evaluateAll((nodes) =>
          nodes.filter((node) => node.getBoundingClientRect().height < 43.5).map((node) => node.textContent))
        expect.soft(low, path + ' small targets').toEqual([])
        await page.screenshot({ path: info.outputPath((path.replace(/[/?=]/g, '_')) + '.png'), fullPage: true })
      }
      expect(errors).toEqual([])
    })
