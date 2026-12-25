import { expect, test, type Page } from '@playwright/test'
import { connectCourse } from './course-fixture'
import { openOwnerSection, openSection } from './local-fixture'

async function open(page: Page) {
  await connectCourse(page)
  await openOwnerSection(page, 'Lộ trình')
  await page.getByRole('link', { name: /^Bài 14, / }).click()
}

/** Answers what is on screen. A wrong answer is chosen on purpose when `wrong` is set. */
async function answer(page: Page, wrong = false) {
  const title = await page.locator('.ask h2').innerText()
  if (title.startsWith('Nối')) {
    const left = page.locator('.match [data-tile^="left"]')
    for (let i = 0; i < await left.count(); i++) {
      if (wrong && i === 0) {
        await left.first().click()
        await page.locator('.match [data-tile="right-1"]').click()
        await expect(page.getByText('Hai ô này chưa khớp. Thử lại nhé.')).toBeVisible()
      }
      await left.nth(i).click()
      await page.locator(`.match [data-tile="right-${i}"]`).click()
    }
  } else if (title === 'Gõ cách đọc') {
    await page.getByLabel('Gõ hiragana hoặc romaji đều được').fill(wrong ? 'ra' : 'rei')
    await page.keyboard.press('Enter')
  } else if (title === 'Xếp thành câu') {
    for (const piece of wrong ? ['です。', '14', '例'] : ['例', '14', 'です。']) await page.locator('.order-bank button').filter({ hasText: piece }).click()
    await page.getByRole('button', { name: 'Trả lời' }).click()
  } else {
    const right = title === 'Phần gạch chân đọc thế nào?' ? 'れい' : title === 'Điền chỗ trống' ? '14' : '例'
    const options = page.locator('.options button')
    await (wrong ? options.filter({ hasNotText: right }) : options.filter({ hasText: right })).first().click()
  }
  await expect(page.locator('.verdict')).toBeVisible()
}

for (const [width, height, colorScheme] of [[360, 740, 'dark'], [1280, 800, 'light']] as const)
  test(`ten right answers earn a stamp that stays, at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ colorScheme })
    await open(page)
    await page.getByRole('link', { name: 'Làm mini test' }).click()
    for (let i = 1; i <= 10; i++) {
      await expect(page.getByRole('heading', { name: `Mini test bài 14, câu ${i}/10` })).toBeVisible()
      await answer(page)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 'overflow ' + i).toBe(0)
      expect(await page.locator('.primary:visible').count()).toBe(1)
      if (i < 8) await page.screenshot({ path: info.outputPath(`question-${i}.png`), fullPage: true })
      await page.getByRole('button', { name: i < 10 ? 'Câu tiếp' : 'Xem kết quả' }).click()
    }
    await expect(page.getByRole('heading', { name: '10/10 câu đúng' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Ôn các từ vừa sai' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Đóng dấu' }).click()
    await expect(page.getByRole('img', { name: /^Dấu ga bài 14/ })).toBeVisible()
    await page.waitForTimeout(1200)
    await page.screenshot({ path: info.outputPath('stamp.png'), fullPage: true })
    await page.getByRole('link', { name: 'Xem trên lộ trình' }).click()
    await expect(page.getByRole('link', { name: /^Bài 14, .*có dấu ga$/ })).toBeVisible()
    // The test is not a review: nothing was learned and nothing is due.
    await expect(page.getByRole('link', { name: 'Bài 14, Nhờ vả, chưa học, có dấu ga' })).toBeVisible()
  })

test('a wrong answer explains itself, can be redone, and still counts as wrong', async ({ page }) => {
  await open(page)
  await page.getByRole('link', { name: 'Làm mini test' }).click()
  for (let i = 1; i <= 10; i++) {
    const wrong = [1, 3, 5].includes(i)
    await answer(page, wrong)
    if (wrong && i > 1) {
      await expect(page.locator('.verdict')).toContainText('Chưa đúng. Đáp án: れい')
      await expect(page.locator('.verdict')).toContainText('đọc là れい.')
      await page.getByRole('button', { name: 'Làm lại câu này' }).click()
      await answer(page)
      await expect(page.locator('.verdict')).toContainText('Điểm vẫn tính theo lần đầu.')
    }
    await page.getByRole('button', { name: i < 10 ? 'Câu tiếp' : 'Xem kết quả' }).click()
  }
  await expect(page.getByRole('heading', { name: '7/10 câu đúng' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Đóng dấu' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Làm lại mini test' })).toBeVisible()
  await page.getByRole('link', { name: 'Ôn các từ vừa sai' }).click()
  await expect(page.getByText('Thẻ 1 / 4')).toBeVisible()
})

test('a right listening answer leaves a heard mark', async ({ page }) => {
  await open(page)
  await page.getByRole('link', { name: /Nghe chưa nghe/ }).click()
  await page.getByRole('button', { name: '本' }).click()
  await expect(page.getByText('Chưa đúng. Đọc lời thoại rồi chọn lại nhé.')).toBeVisible()
  await expect(page.getByRole('link', { name: /Nghe chưa nghe/ })).toBeVisible()
  await page.locator('.options button').filter({ hasText: '例' }).click()
  await expect(page.getByRole('link', { name: /Nghe đã nghe/ })).toBeVisible()
  await expect(page.getByText('Đã học 0/23 mục, 0%')).toBeVisible()
})

test('the reading setting carries across screens and reloads', async ({ page }) => {
  await open(page)
  // By level, an N5 word with a kanji not taught yet leads with its kana.
  const list = page.locator('.word-list')
  await expect(list.locator('.kana-first').first()).toBeVisible()
  await page.getByRole('button', { name: 'Ẩn', exact: true }).click()
  await expect(list.locator('.kana-first, rt')).toHaveCount(0)
  await openOwnerSection(page, 'Tài khoản')
  await expect(page.getByRole('button', { name: 'Ẩn', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Luôn hiện' }).click()
  await openSection(page, 'Lộ trình')
  await page.getByRole('link', { name: /^Bài 14, / }).click()
  await expect(list.locator('rt').first()).toBeVisible()
})
