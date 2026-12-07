import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import type { ContentEntry } from '@htn/content'
import type { WorkspaceState } from '../src/workspace'
import { connectFixture, ownerId, publishFixture, recordedReviews } from './local-fixture'

test.beforeAll(publishFixture)
test.beforeEach(async ({ page }) => { await connectFixture(page) })

test('E05 browser composition keeps Japanese input and rubric separates variants, hints and near answers', async ({ page, context }) => {
  await page.goto('/hoc')
  const answer = page.getByLabel('Câu trả lời tiếng Nhật')
  const start = async (exam = false) => {
    await page.getByRole('button', { name: exam ? 'Làm đề luyện' : 'Bắt đầu luyện', exact: true }).click()
    await expect(answer).toBeVisible()
  }
  const nextAttempt = () => page.getByRole('link', { name: 'Tạm dừng' }).click()
  const submit = () => page.getByRole('button', { name: 'Nộp', exact: true }).click()
  await start()
  await answer.focus()
  await answer.evaluate((input) => {
    input.addEventListener('compositionstart', () => { input.dataset.testComposing = 'yes' })
    input.addEventListener('compositionend', () => { input.dataset.testComposing = 'no' })
  })
  const cdp = await context.newCDPSession(page)
  await cdp.send('Input.imeSetComposition', { text: '架空猫', selectionStart: 3, selectionEnd: 3 })
  await expect(answer).toHaveAttribute('data-test-composing', 'yes')
  await answer.press('Enter')
  await expect(page.getByText('Đúng độc lập', { exact: true })).toHaveCount(0)
  if (await answer.getAttribute('data-test-composing') === 'yes') {
    await cdp.send('Input.insertText', { text: '架空猫' })
  }
  await expect(answer).toHaveValue('架空猫')
  await submit()
  await expect(page.getByText('Đúng độc lập', { exact: true })).toBeVisible()
  await nextAttempt()
  await expect(page.getByText('1 lượt chờ đồng bộ')).toBeVisible()

  await start()
  await page.getByRole('button', { name: 'Mở gợi ý' }).click()
  await page.getByLabel('Đổi romaji sang kana').check()
  await answer.fill('kakuuneko')
  await expect(page.locator('output')).toHaveText('かくうねこ')
  await submit()
  await expect(page.getByText('Có trợ giúp', { exact: true })).toBeVisible()
  await nextAttempt()

  await start()
  await answer.fill('かくねこ')
  await submit()
  const near = page.getByRole('button', { name: 'Giữ biến thể, chưa chấm' })
  await expect(near).toBeVisible()
  await near.click()
  await expect(page.getByText('Chưa chấm', { exact: true })).toBeVisible()
  await nextAttempt()

  await start(true)
  await expect(page.getByRole('button', { name: 'Mở gợi ý' })).toHaveCount(0)
  await answer.fill('かくねこ')
  await submit()
  await expect(page.getByText(/Câu 2 \/ /)).toBeVisible()
  await expect(near).toHaveCount(0)
  await nextAttempt()
  await expect(page.getByText('4 lượt chờ đồng bộ')).toBeVisible()
})

test('E05-01 every fixture exercise kind saves and reopens the matching revision', async ({ page }) => {
  const entries: ContentEntry[] = JSON.parse(await readFile(
    new URL('../../../packages/content/fixtures/p06-exercises.json', import.meta.url), 'utf8'))
  const questions = entries.flatMap((entry) => entry.questions ?? [])
  await page.goto('/hoc')
  for (const [index, question] of questions.entries()) {
    await page.getByLabel('Dạng câu luyện').selectOption(question.kind)
    await page.getByRole('button', { name: 'Bắt đầu luyện', exact: true }).click()
    await expect(page.getByText(question.prompt, { exact: false })).toBeVisible()
    const answer = question.answers[0]
    if (question.kind === 'listening' || question.kind === 'dictation') {
      await expect(page.getByRole('button', { name: 'Nghe tiếng Nhật' })).toBeVisible()
    }
    if (question.choices) await page.getByRole('radio', { name: answer, exact: true }).check()
    else if (question.tokens) {
      for (const word of answer.split(' ')) await page.getByRole('button', { name: word, exact: true }).click()
    } else {
      await page.getByLabel(question.kind === 'jp-vn' ? 'Câu trả lời tiếng Việt' : 'Câu trả lời tiếng Nhật').fill(answer)
    }
    await page.getByRole('button', { name: 'Nộp', exact: true }).click()
    await expect(page.getByText('Đúng độc lập', { exact: true })).toBeVisible()
    await expect(page.getByText(question.explanation, { exact: true })).toBeVisible()
    await page.getByRole('link', { name: 'Tạm dừng' }).click()
    await expect(page.getByText(`${index + 1} lượt chờ đồng bộ`, { exact: true })).toBeVisible()
    await page.getByRole('button', { name: /^Đúng độc lập · Bản \d+/ }).first().click()
    const history = page.locator('article.exercise-feedback')
    await expect(history.getByText(new RegExp(`^Bản \\d+ · p06-\\d+-${question.id}$`))).toBeVisible()
    await expect(history.getByText(question.explanation, { exact: true })).toBeVisible()
    console.log(`PASS E05-01 ${question.kind}: ${question.id}, correct and one queued review`)
  }
  expect(questions).toHaveLength(11)
})

test('guest resumes a draft, studies, reviews, signs in and synchronizes', async ({ page, context }, info) => {
  const nav = page.getByRole('navigation', { name: 'Điều hướng chính' })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Hôm nay', exact: true })).toBeVisible()
  await page.getByLabel('Mục tiêu (phút)').selectOption('5')
  await expect(page.getByText('0 / 5 phút')).toBeVisible()
  await page.getByRole('link', { name: 'Bắt đầu kế hoạch' }).click()
  const answer = page.getByLabel('Câu trả lời tiếng Nhật')
  await answer.fill('かくうねこ')
  await expect(page.getByText('Đã lưu nháp trên thiết bị.')).toBeVisible()
  await page.getByRole('button', { name: 'Chế độ tập trung' }).click()
  await expect(nav).toBeHidden()
  await page.keyboard.press('Escape')
  await expect(nav).toBeVisible()

  await context.setOffline(true)
  await expect(page.getByRole('status').filter({ hasText: 'Mất kết nối.' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Nộp', exact: true })).toHaveCount(0)
  await context.setOffline(false)
  await expect(answer).toHaveValue('かくうねこ')
  await nav.getByRole('link', { name: 'Hôm nay' }).click()
  await page.getByRole('link', { name: 'Kế hoạch hôm nay', exact: true }).click()
  await page.reload()
  await expect(answer).toHaveValue('かくうねこ')
  await expect(page.getByText(/Câu 1 \/ 5/)).toBeVisible()
  await answer.dispatchEvent('compositionstart')
  await answer.press('Enter')
  await expect(answer).toHaveValue('かくうねこ')
  await expect(page.getByText('Đúng độc lập', { exact: true })).toHaveCount(0)
  await answer.dispatchEvent('compositionend')
  await page.getByRole('button', { name: 'Nộp', exact: true }).click()
  await expect(page.getByText('Đúng độc lập', { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByText('Đúng độc lập', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Tiếp tục' }).click()
  await expect(page.getByText(/Câu 2 \/ 5/)).toBeVisible()
  const secondAnswer = page.getByLabel('Câu trả lời tiếng Việt')
  await secondAnswer.fill('Mèo tưởng tượng')
  await expect(page.getByText('Đã lưu nháp trên thiết bị.')).toBeVisible()
  const draftUrl = page.url()
  await page.getByRole('link', { name: 'Tạm dừng' }).click()
  const pending = page.getByText('1 lượt chờ đồng bộ', { exact: true })
  await expect(pending).toBeVisible()
  const beforeOffline = recordedReviews()
  const palette = page.getByRole('dialog', { name: 'Tìm trang hoặc kiến thức' })
  const lookup = palette.getByRole('searchbox', { name: 'Từ khóa' })
  const match = palette.getByRole('link', { name: /起きます/ })
  const trigger = page.getByRole('button', { name: /Tìm trang hoặc kiến thức/ })
  await trigger.click()
  await lookup.fill('thuc dai')
  await expect(match).toBeVisible()
  await context.setOffline(true)
  await expect(palette.getByRole('status')).toHaveText('Mất kết nối. Bạn vẫn có thể tìm trang. Kết nối lại để tìm học liệu.')
  await expect(lookup).toHaveValue('thuc dai')
  await expect(match).toHaveCount(0)
  await page.screenshot({ path: info.outputPath('e09-offline-palette.png') })
  await lookup.fill('Hôm nay')
  await expect(palette.getByRole('link', { name: 'Hôm nay', exact: true })).toBeVisible()
  await palette.getByRole('button', { name: 'Đóng' }).click()
  await expect(palette).toHaveCount(0)
  await expect(trigger).toBeFocused()
  await expect(pending).toBeVisible()
  await page.getByRole('link', { name: 'Tiếp tục Kế hoạch hôm nay', exact: true }).click()
  await expect(page).toHaveURL(draftUrl)
  await expect(page.getByRole('status').filter({ hasText: 'Bản nháp đã lưu vẫn còn trên thiết bị.' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Nộp', exact: true })).toHaveCount(0)
  expect(recordedReviews()).toBe(beforeOffline)
  await context.setOffline(false)
  await expect(secondAnswer).toHaveValue('Mèo tưởng tượng')
  await page.getByRole('link', { name: 'Tạm dừng' }).click()
  await expect(pending).toBeVisible()
  await trigger.click()
  await lookup.fill('thuc dai')
  await expect(match).toBeVisible()
  await palette.getByRole('button', { name: 'Đóng' }).click()
  await page.getByRole('link', { name: 'Tiếp tục Kế hoạch hôm nay', exact: true }).click()
  await expect(secondAnswer).toHaveValue('Mèo tưởng tượng')
  console.log('PASS E09-02 guest draft and one pending review survive offline with open palette and reconnect')

  await page.getByRole('button', { name: 'Công cụ học' }).click()
  await page.getByRole('button', { name: 'Lật thẻ của câu này' }).click()
  await expect(page.getByText('Đã xem đáp án hoặc tra cứu.', { exact: false })).toBeVisible()
  await page.getByLabel('Ghi chú học').fill('Ghi chú riêng cho bài thử')
  await page.getByLabel('Câu trả lời tiếng Việt').fill('Mèo tưởng tượng')
  await page.getByRole('button', { name: 'Nộp', exact: true }).click()
  await expect(page.getByText('Có trợ giúp', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Tạm dừng' }).click()
  await expect(page.getByText('2 lượt chờ đồng bộ')).toBeVisible()
  await nav.getByRole('link', { name: 'Ôn tập' }).click()
  await expect(page.getByText(/1 lượt đã tính/)).toBeVisible()
  await nav.getByRole('link', { name: 'Khám phá' }).click()
  const downloaded = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Xuất ghi chú của tôi' }).click()
  expect(await readFile((await (await downloaded).path())!, 'utf8')).toBe('Ghi chú riêng cho bài thử')

  await nav.getByRole('link', { name: 'Cá nhân' }).click()
  await page.getByLabel('Email').fill('learner@fixture.example.invalid')
  await page.getByLabel('Mật khẩu').fill('fixture-only')
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
  await expect(page.getByText('Đã đăng nhập.')).toBeVisible()
  await expect.poll(recordedReviews).toBe(2)
  await nav.getByRole('link', { name: 'Ôn tập' }).click()
  await page.getByRole('button', { name: 'Đồng bộ lịch sử' }).click()
  await expect(page.getByText(/1 lượt đã tính/)).toBeVisible()
  await expect(page.getByText('1 có gợi ý', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: 'Đồng bộ lịch sử' }).click()
  await expect(page.getByRole('button', { name: 'Đồng bộ lịch sử' })).toBeEnabled()
  expect(recordedReviews()).toBe(2)
  await page.screenshot({ path: info.outputPath('owner-review.png') })
  await nav.getByRole('link', { name: 'Hôm nay' }).click()
  await expect(page.locator('.draft-list')).toHaveCount(0)
  await nav.getByRole('link', { name: 'Học' }).click()
  await page.getByRole('button', { name: 'Bắt đầu luyện' }).click()
  await answer.fill('かくう')
  await expect(page.getByText('Đã lưu nháp trên thiết bị.')).toBeVisible()
  await page.reload()
  await page.getByRole('link', { name: 'Đăng nhập để mở bản nháp của tài khoản' }).click()
  await page.getByLabel('Email').fill('learner@fixture.example.invalid')
  await page.getByLabel('Mật khẩu').fill('fixture-only')
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
  await expect(answer).toHaveValue('かくう')
  await nav.getByRole('link', { name: 'Cá nhân' }).click()
  await page.getByRole('button', { name: 'Đăng xuất' }).click()
  await nav.getByRole('link', { name: 'Hôm nay' }).click()
  await expect(page.locator('.draft-list').getByRole('link', { name: 'Kế hoạch hôm nay' })).toBeVisible()
})

for (const { profile, width, height } of [
  { profile: 'guest', width: 1280, height: 720 },
  { profile: 'guest', width: 390, height: 844 },
  { profile: 'owner', width: 1280, height: 720 },
]) {
  const size = `${width}x${height}`
  test(`E09-01 ${profile} draft restores its question, answer and scroll at ${size}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height })
    await page.addInitScript(() => { history.scrollRestoration = 'manual' })
    const signIn = async () => {
      await page.getByLabel('Email').fill('learner@fixture.example.invalid')
      await page.getByLabel('Mật khẩu').fill('fixture-only')
      await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
    }
    if (profile === 'owner') {
      await page.goto('/ca-nhan')
      await signIn()
      await expect(page.getByText('Đã đăng nhập.')).toBeVisible()
      await page.getByRole('navigation').getByRole('link', { name: 'Học', exact: true }).click()
    } else {
      await page.goto('/hoc')
    }
    await page.getByRole('button', { name: 'Bắt đầu luyện', exact: true }).click()
    await page.getByLabel('Câu trả lời tiếng Nhật').fill('かくうねこ')
    await page.getByRole('button', { name: 'Nộp', exact: true }).click()
    await page.getByRole('button', { name: 'Tiếp tục' }).click()
    const question = page.getByText(/^架空猫 nghĩa là gì\?/)
    const position = page.getByText(/^Câu 2 \/ \d+ · Bản \d+$/)
    const answer = page.getByLabel('Câu trả lời tiếng Việt')
    const draftAnswer = 'Mèo tưởng tượng – nháp thử cuộn'
    await expect(question).toBeVisible()
    const prompt = await question.innerText()
    await expect(position).toBeVisible()
    const progress = await position.innerText()
    await page.getByRole('button', { name: 'Mở gợi ý' }).click()
    await answer.fill(draftAnswer)
    await expect(page.getByText('Đã lưu nháp trên thiết bị.')).toBeVisible()

    const url = page.url()
    const draftId = new URL(url).searchParams.get('nhap')!
    const max = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)
    expect(max).toBeGreaterThanOrEqual(64)
    const checkpoint = Math.round(max * 0.6)
    await page.evaluate((y) => { (document.activeElement as HTMLElement)?.blur(); window.scrollTo(0, y) }, checkpoint)
    await expect.poll(() => page.evaluate(async ({ id, scope }) => {
      const workspaceModule = '/src/workspace.ts'
      const { readWorkspace } = await import(workspaceModule) as { readWorkspace(scope: string): Promise<WorkspaceState> }
      const draft = (await readWorkspace(scope)).drafts[id]
      return { answer: draft?.answer.answer, scrollY: draft?.scrollY }
    }, { id: draftId, scope: profile === 'owner' ? ownerId : 'guest' })).toEqual({ answer: draftAnswer, scrollY: checkpoint })
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(checkpoint)
    await page.screenshot({ path: info.outputPath('before-reload.png') })

    await page.reload()
    if (profile === 'owner') {
      const reopen = page.getByRole('link', { name: 'Đăng nhập để mở bản nháp của tài khoản' })
      await expect(reopen).toBeVisible()
      await expect(answer).toHaveCount(0)
      await expect(question).toHaveCount(0)
      await reopen.click()
      await signIn()
    }
    await expect(page).toHaveURL(url)
    await expect(question).toHaveText(prompt)
    await expect(position).toHaveText(progress)
    await expect(answer).toHaveValue(draftAnswer)
    await expect.poll(() => page.evaluate((y) => Math.abs(window.scrollY - y), checkpoint)).toBeLessThanOrEqual(2)
    const restored = await page.evaluate(() => ({ y: window.scrollY, max: document.documentElement.scrollHeight - innerHeight }))
    await page.screenshot({ path: info.outputPath('after-reload.png') })
    console.log(`PASS E09-01 ${profile} ${size}: ${progress}; scroll ${checkpoint}/${max} -> ${restored.y}/${restored.max} CSS px (tolerance 2)`)
  })
}

test('dashboard reorder, scoped Explorer actions, comparison, palette and mobile', async ({ page }, info) => {
  await page.goto('/')
  const panels = page.locator('.today-panels > section')
  await page.getByRole('button', { name: 'Đưa Bài dang dở lên' }).press('Enter')
  await expect(panels.first()).toHaveAttribute('aria-labelledby', 'today-drafts')
  await panels.first().getByText('⠿').dragTo(panels.nth(1))
  await expect(panels.first()).toHaveAttribute('aria-labelledby', 'today-plan')
  for (let count = 0; count < 4; count++) {
    await page.getByRole('navigation').getByRole('link', { name: 'Học' }).click()
    await page.getByRole('button', { name: 'Bắt đầu luyện' }).click()
    await page.getByRole('link', { name: 'Tạm dừng' }).click()
  }
  await page.getByRole('navigation').getByRole('link', { name: 'Hôm nay' }).click()
  await expect(page.locator('.draft-list > li')).toHaveCount(3)

  await page.evaluate(() => document.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })))
  await page.keyboard.press('Control+k')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.evaluate(() => document.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })))
  await page.keyboard.press('Control+k')
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.getByLabel('Từ khóa').fill('thuc dai')
  await page.getByRole('link', { name: /起きます/ }).click()
  await expect(page.getByRole('heading', { name: '起きます' })).toBeVisible()
  await page.getByRole('link', { name: 'Về Khám phá' }).click()

  const filter = page.getByLabel('Loại học liệu')
  await filter.selectOption('grammar')
  await expect(page.getByText(/2 kết quả/)).toBeVisible()
  await page.getByLabel('Chọn tất cả kết quả lọc').check()
  await page.getByRole('button', { name: 'Đánh dấu đã biết' }).click()
  await expect(page.getByText('Đã biết', { exact: true })).toHaveCount(2)
  await page.getByLabel('Nhãn', { exact: true }).fill('Động từ')
  await page.getByLabel('Bộ từ cá nhân').fill('N5 luyện tập')
  await page.getByRole('button', { name: 'Gán nhãn hoặc bộ từ' }).click()
  await expect(page.getByText('Nhãn Động từ')).toHaveCount(2)
  await page.getByRole('button', { name: 'So sánh', exact: true }).click()
  const comparison = page.getByRole('region', { name: 'So sánh Ngữ pháp' })
  await expect(comparison.getByRole('article')).toHaveCount(2)
  await page.getByLabel('Độ rộng vùng chính').press('ArrowLeft')
  await expect(page.getByLabel('Độ rộng vùng chính')).toHaveValue('62')
  await page.screenshot({ path: info.outputPath('desktop-comparison.png') })

  const wait = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Xuất bảng ngữ pháp đã lọc' }).click()
  const file = await wait
  expect(file.suggestedFilename()).toBe('bang-ngu-phap.json')
  const exported = JSON.parse(await readFile((await file.path())!, 'utf8'))
  expect(exported.items.map((item: { text: string }) => item.text).sort()).toEqual(['休みます', '起きます'].sort())
  expect(exported.items.every((item: { source: { license: string } }) => item.source.license === 'FIXTURE')).toBe(true)
  await page.reload()
  await expect(filter).toHaveValue('grammar')

  await filter.selectOption('kanji')
  await expect(comparison).toHaveCount(0)
  const compare = page.getByRole('button', { name: 'So sánh', exact: true })
  const kanji = page.getByRole('region', { name: 'So sánh Kanji' })
  const cards = kanji.getByRole('article')
  const card = (text: string) => cards.filter({ has: page.getByRole('heading', { name: text, exact: true }) })
  const expectKanji = async (text: string, reading: string, romaji: string, meaning: string) => {
    const panel = card(text)
    await expect(panel.getByRole('heading')).toHaveAttribute('lang', 'ja')
    await expect(panel.locator('p[lang="ja"]')).toHaveText(reading)
    await expect(panel.getByText(romaji, { exact: true })).toBeVisible()
    await expect(panel.getByRole('listitem')).toHaveText([meaning])
  }
  for (const { width, height, layout } of [
    { width: 1280, height: 720, layout: 'desktop' },
    { width: 390, height: 844, layout: 'mobile' },
  ]) {
    await page.setViewportSize({ width, height })
    await filter.selectOption('kanji')
    await expect(page.getByText('3 kết quả', { exact: false })).toBeVisible()
    const checkKanjiLayout = async (pair: string) => {
      const first = (await cards.first().boundingBox())!
      const second = (await cards.last().boundingBox())!
      if (layout === 'mobile') {
        expect(first.y + first.height).toBeLessThan(second.y)
        expect(first.x).toBe(second.x)
        const overflow = await kanji.evaluate((region) => {
          const overflowX = (element: Element) => element.scrollWidth - element.clientWidth
          return [document.documentElement, region, ...region.querySelectorAll('article')].map(overflowX)
        })
        expect(overflow).toEqual([0, 0, 0, 0])
        console.log(`E09-02 mobile ${pair}: ${width}x${height}, horizontal overflow page/region/cards ${overflow.join('/')}, CSS px`)
      } else {
        expect(first.x + first.width).toBeLessThan(second.x)
        expect(first.y).toBe(second.y)
      }
    }
    await page.getByRole('checkbox', { name: 'Chọn 猫', exact: true }).check()
    await page.getByRole('checkbox', { name: 'Chọn 鳥', exact: true }).check()
    await compare.click()
    await expect(cards).toHaveCount(2)
    await expectKanji('猫', 'ねこ', 'neko', 'Ký tự mẫu cho thẻ mèo')
    await expectKanji('鳥', 'とり', 'tori', 'Ký tự mẫu cho thẻ chim')
    await checkKanjiLayout('猫 + 鳥')
    await kanji.screenshot({ path: info.outputPath(`e09-compare-kanji-${layout}-first.png`) })

    await page.getByRole('checkbox', { name: 'Chọn 鳥', exact: true }).uncheck()
    await page.getByRole('checkbox', { name: 'Chọn 犬', exact: true }).check()
    await compare.click()
    await expect(cards).toHaveCount(2)
    await expectKanji('猫', 'ねこ', 'neko', 'Ký tự mẫu cho thẻ mèo')
    await expectKanji('犬', 'いぬ', 'inu', 'Ký tự mẫu cho thẻ chó')
    await expect(card('鳥')).toHaveCount(0)
    await expect(kanji.getByText(/とり|tori|Ký tự mẫu cho thẻ chim/)).toHaveCount(0)
    await checkKanjiLayout('猫 + 犬')
    await kanji.screenshot({ path: info.outputPath(`e09-compare-kanji-${layout}-replaced.png`) })
    console.log(`PASS E09-02 Kanji at ${width}x${height}: 猫 + 鳥 -> 猫 + 犬, readings and meanings scoped to each card`)

    await filter.selectOption('vocabulary')
    await expect(kanji).toHaveCount(0)
  }

  await expect(page.getByText('Đã biết', { exact: true })).toHaveCount(0)
  const vocabulary = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Xuất bộ từ đã lọc' }).click()
  expect(JSON.parse(await readFile((await (await vocabulary).path())!, 'utf8')).items).toHaveLength(1)
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await page.screenshot({ path: info.outputPath('mobile-explorer.png') })
  await page.getByLabel('Chọn tất cả kết quả lọc').check()
  await page.getByRole('button', { name: 'Chọn để ôn' }).click()
  await page.getByRole('link', { name: 'Ôn mục đã chọn', exact: true }).click()
  await expect(page.getByText(/Câu 1 \/ 10/)).toBeVisible()
})

test('E14 keyboard dialog, theme isolation, ruby and reduced motion in the web preview', async ({ page, browser, baseURL }, info) => {
  await page.goto('/components')
  const trigger = page.getByRole('button', { name: /Tìm trang hoặc kiến thức/ })
  await page.keyboard.press('Control+k')
  const dialog = page.getByRole('dialog', { name: 'Tìm trang hoặc kiến thức' })
  const query = dialog.getByRole('searchbox', { name: 'Từ khóa' })
  await expect(query).toBeFocused()
  await expect(query).toHaveCSS('outline-style', 'solid')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toBeFocused()

  const card = page.locator('.sample-card')
  await expect(card.locator('span[lang="ja"] ruby rt').first()).toHaveText('きょう')
  await expect(card).toHaveCSS('animation-name', 'reveal')
  await page.getByLabel('Hiện furigana').uncheck()
  await expect(card.locator('rt')).toHaveCount(0)
  await expect(card).toContainText('学校で漢字')
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' })
  await expect(card).toHaveCSS('animation-name', 'none')
  await page.getByRole('button', { name: 'Xem nghĩa tiếng Việt' }).press('Enter')
  await expect(card).toHaveText('Hôm nay tôi học tiếng Nhật. Tôi đọc chữ Hán ở trường.')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await page.screenshot({ path: info.outputPath('e14-mobile-text-200.png') })

  await page.goto('/ca-nhan')
  const other = await browser.newContext({ baseURL, colorScheme: 'light' })
  try {
    const second = await other.newPage()
    await second.goto('/ca-nhan')
    const theme = page.getByLabel('Giao diện')
    for (const value of ['light', 'dark'] as const) {
      await theme.selectOption(value)
      await expect(page.locator('html')).toHaveAttribute('data-theme', value)
      const contrast = await page.evaluate(() => {
        const style = getComputedStyle(document.documentElement)
        const luminance = (color: string) => {
          const hex = color.trim().replace(/^#/, '')
          const bytes = (hex.length === 3 ? [...hex].map((digit) => digit.repeat(2)) : hex.match(/../g)!)
            .map((byte) => Number.parseInt(byte, 16) / 255)
            .map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
          return 0.2126 * bytes[0] + 0.7152 * bytes[1] + 0.0722 * bytes[2]
        }
        const levels = ['--action', '--on-action'].map((name) => luminance(style.getPropertyValue(name)))
        return (Math.max(...levels) + 0.05) / (Math.min(...levels) + 0.05)
      })
      expect(contrast).toBeGreaterThanOrEqual(4.5)
      console.log(`E14 primary contrast ${value}: ${contrast.toFixed(2)}:1`)
    }
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await expect(second.getByLabel('Giao diện')).toHaveValue('system')
    await expect(second.locator('html')).toHaveCSS('color-scheme', 'light')
  } finally {
    await other.close()
  }
})
