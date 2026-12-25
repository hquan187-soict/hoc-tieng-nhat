import { createHash } from 'node:crypto'
import { test, expect } from '@playwright/test'
import { openSection } from './local-fixture'
import { readFileSync, readdirSync } from 'node:fs'

function rows(level: string, kind: string) {
  const dir = new URL('../../../content/' + level.toLowerCase() + '/' + kind + '/', import.meta.url)
  return readdirSync(dir).filter(file => file.endsWith('.json')).sort().flatMap(file =>
    JSON.parse(readFileSync(new URL(file, dir), 'utf8')))
}

test('owner studies the published N5–N3 catalog and completes three full mocks', async ({ page }) => {
  test.setTimeout(240_000)
  page.setDefaultTimeout(20000)
  const nav = (name: string) => openSection(page, name)
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  const levels = ['N5', 'N4', 'N3']
  await page.goto('/ca-nhan')
  await page.getByLabel('Email', { exact: true }).fill('p09@fixture.example.invalid')
  await page.getByLabel('Mật khẩu', { exact: true }).fill('fixture-only')
  await click('Đăng nhập')
  await expect(page.getByText('Đã đăng nhập.')).toBeVisible()
  await nav('Tra cứu')
  await expect(page.getByText(/4820 kết quả/)).toBeVisible({ timeout: 45000 })
  for (const level of levels) {
    await page.getByRole('group', { name: 'Cấp độ' }).getByRole('button', { name: level }).click()
    for (const kind of ['vocabulary', 'kanji', 'grammar']) {
      const entry = rows(level, kind)[0]
      await page.getByRole('group', { name: 'Loại học liệu' }).getByRole('button', { name: { vocabulary: 'Từ vựng', kanji: 'Kanji', grammar: 'Ngữ pháp' }[kind] }).click()
      await page.getByPlaceholder('Kana, romaji hoặc tiếng Việt').fill(entry.text ?? entry.point)
      await expect(page.locator('.explorer-grid a[href="/kham-pha/' + entry.id + '"]')).toBeVisible()
    }
    console.log(level, 'vocabulary, kanji and grammar found')
  }
  await nav('Bài tập')
  const start = page.getByRole('button', { name: 'Bắt đầu luyện', exact: true })
  await expect(start).toBeVisible({ timeout: 45000 })
  const practice = page.getByRole('combobox', { name: 'Dạng câu luyện' })
  const gap = async (above: typeof start, below: typeof start) => {
    const a = await above.boundingBox()
    const b = await below.boundingBox()
    expect(b!.y - a!.y - a!.height).toBeGreaterThanOrEqual(12)
  }
  await gap(practice, start)
  await start.click()
  const prompts = new Set(rows('N5', 'vocabulary').flatMap((r: { questions?: { prompt: string }[] }) =>
    r.questions?.map(q => q.prompt) ?? []))
  await expect.poll(async () => (await page.locator('main p').allTextContents()).some(text => prompts.has(text)),
    { timeout: 45000 }).toBe(true)
  console.log('Practice prompt matched N5 bank')
  await page.getByRole('link', { name: 'Tạm dừng' }).click()
  await page.route('**/api/v1/content-v2', async route => {
    const response = await route.fetch()
    const header = await response.json()
    const manifest = JSON.parse(header.manifestPayload)
    delete manifest.lessons.find((row: { id: string }) => row.id === 'n5-listening-002').segments
    header.manifestPayload = JSON.stringify(manifest)
    header.sha256 = createHash('sha256').update(header.manifestPayload).digest('hex')
    await route.fulfill({ response, json: header })
  })
  await nav('Nghe đọc nói viết')
  const level = (id: string) => page.locator('.lesson-panel').getByRole('button', { name: id.slice(0, 2).toUpperCase(), exact: true }).click()
  await level('n5-reading-001')
  await page.getByRole('combobox', { name: 'Bài đọc', exact: true }).selectOption('n5-reading-001')
  await expect(page.getByText(rows('N5', 'reading')[0].content, { exact: true })).toBeVisible()
  // Vite does not apply the Pages response headers during local tests.
  const headers = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8')
  const media = headers.match(/media-src [^;]+/)?.[0]
  expect(media).toBe("media-src 'self' blob:")
  await page.evaluate(policy => {
    const meta = document.createElement('meta')
    meta.httpEquiv = 'Content-Security-Policy'
    meta.content = policy
    document.head.append(meta)
  }, media!)
  await page.getByRole('link', { name: 'Nghe', exact: true }).click()
  const lesson = page.getByRole('combobox', { name: 'Bài nghe', exact: true })
  for (const id of ['n5-listening-001', 'n3-listening-003']) {
    await level(id)
    await lesson.selectOption(id)
    const item = rows(id.slice(0, 2), 'listening').find(row => row.id === id)
    const question = page.getByRole('heading', { name: item.question, exact: true })
    await expect(question).toBeVisible()
    const audio = page.locator('audio')
    await audio.evaluate((el: HTMLAudioElement) => el.play())
    await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.currentTime)).toBeGreaterThan(0.25)
    await click('Tạm dừng')
    const lines = page.locator('.transcript button')
    await lines.nth(1).click()
    expect(await audio.evaluate((el: HTMLAudioElement) => el.currentTime)).toBeCloseTo(item.segments[1].start, 2)
    await expect(lines.nth(1)).toHaveAttribute('aria-current', 'true')
    await expect(page.getByText(item.explanation, { exact: false })).toHaveCount(0)
    await gap(lesson, page.locator('.postcard'))
    await gap(page.locator('.postcard'), question)
    await gap(question, page.getByRole('button', { name: item.choices[0], exact: true }))
    await click(item.choices[0])
    await expect(page.getByText(item.explanation, { exact: false })).toBeVisible()
  }
  await level('n5')
  await lesson.selectOption('n5-listening-002')
  await click('Phát')
  await expect.poll(() => page.locator('audio').evaluate((el: HTMLAudioElement) => el.currentTime)).toBeGreaterThan(0.2)
  await expect(page.locator('.transcript button')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Lặp câu/ })).toBeDisabled()
  await page.unroute('**/api/v1/content-v2')
  console.log('N5 and N3 AAC playback under Pages media policy and control spacing passed')
  await nav('Luyện đề')
  for (const level of levels) {
    const exam = rows(level, 'mock')[0]
    await page.getByRole('group', { name: 'Cấp độ' }).getByRole('button', { name: level }).click()
    await page.locator(`button[data-set="${exam.id}"]`).click()
    await page.getByRole('combobox', { name: 'Chế độ', exact: true }).selectOption('full')
    await click('Bắt đầu')
    for (const [i, question] of exam.questions.entries()) {
      await expect(page.getByText(question.prompt, { exact: true }).first()).toBeVisible()
      await page.getByRole('radio').nth(question.choices.indexOf(question.answer)).check()
      await click(i + 1 === exam.questions.length ? 'Nộp bài' : 'Lưu và tiếp tục')
    }
    const score = exam.questions.length + '/' + exam.questions.length + ' câu đúng'
    await expect(page.getByText(score, { exact: true })).toBeVisible()
    console.log(exam.id, score)
    await click('Chọn đề khác')
  }
})
