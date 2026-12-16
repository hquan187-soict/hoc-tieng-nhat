import { expect, test } from '@playwright/test'
import { connectFixture, openOwnerSection, publishFixture } from './local-fixture'

test.use({ launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } })
test.beforeAll(publishFixture)
test.beforeEach(async ({ page }) => { await connectFixture(page) })

test('E07 reader follows modes, keeps lookup linked and analyzes pasted text locally', async ({ page }, info) => {
  await openOwnerSection(page, 'Học')
  await page.getByRole('link', { name: 'Luyện đọc, nghe, nói, viết' }).click()
  await expect(page.getByRole('heading', { name: 'Kỹ năng' })).toBeVisible()
  await expect(page.locator('rt').filter({ hasText: 'かくうねこ' })).toBeVisible()
  await page.getByRole('combobox', { name: 'Furigana', exact: true }).selectOption('never')
  await expect(page.locator('rt')).toHaveCount(0)
  await page.getByRole('combobox', { name: 'Furigana', exact: true }).selectOption('tap')
  await page.getByRole('button', { name: 'Furigana câu 1' }).click()
  await expect(page.locator('rt').filter({ hasText: 'かくうねこ' })).toBeVisible()
  await page.getByRole('combobox', { name: 'Bản dịch', exact: true }).selectOption('tap')
  const translation = page.getByText('Chú mèo tưởng tượng ở trong trang vở.', { exact: true })
  await expect(translation).toHaveCount(0)
  await page.getByRole('button', { name: 'Bản dịch câu 1' }).click()
  await expect(translation).toBeVisible()
  await page.getByRole('combobox', { name: 'Bản dịch', exact: true }).selectOption('after')
  await expect(translation).toHaveCount(0)
  await page.getByRole('button', { name: 'Trong trang vở', exact: true }).click()
  await expect(translation).toBeVisible()
  await expect(page.getByText('Đúng theo đoạn đọc.')).toBeVisible()
  await page.getByRole('link', { name: 'Tra 架空猫' }).click()
  await expect(page).toHaveURL(/\/kham-pha\/p04-fixture-vocab$/)
  await expect(page.getByText('Mèo tưởng tượng', { exact: true })).toBeVisible()
  await page.goBack()
  for (const id of ['dialogue', 'email', 'culture', 'jlpt', 'official-news']) {
    await page.getByLabel('Đoạn đọc').selectOption(id)
    await expect(page.locator('fieldset legend')).toBeVisible()
  }
  await expect(page.getByRole('link', { name: 'Mở trang chính thức của JMA' }))
    .toHaveAttribute('href', /^https:\/\/www\.jma\.go\.jp\//)
  const requests: string[] = []
  page.on('request', (request) => {
    if (['fetch', 'xhr', 'websocket'].includes(request.resourceType())) requests.push(request.method())
  })
  const source = '今日、図書館ではありません。 架空猫神社'
  await page.getByLabel('Đoạn tiếng Nhật').fill(source)
  await page.getByRole('button', { name: 'Phân tích' }).click()
  const result = page.getByLabel('Đoạn đã phân tích')
  await expect(result.locator('mark').filter({ hasText: '今日' })).toBeVisible()
  await expect(result.locator('mark').filter({ hasText: '架空猫神社' })).toBeVisible()
  await expect(result.locator('rt')).toHaveText(['としょかん'])
  await expect(page.getByText(/Mẫu phủ định lịch sự/)).toBeVisible()
  expect(requests).toEqual([])
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await page.screenshot({ path: info.outputPath('e07-reader.png'), fullPage: true })
})

test('E07 checks the audio file before playback and replays two cues offline with transcript and dictation', async ({ page, context }, info) => {
  await page.addInitScript(() => {
    Object.defineProperty(window.speechSynthesis, 'getVoices', {
      value: () => [{ lang: 'ja-JP', localService: false }],
    })
  })
  await page.goto('/hoc/ky-nang?ky-nang=nghe')
  await page.getByRole('button', { name: 'Đọc bằng giọng thiết bị' }).click()
  await expect(page.getByText(/chưa có giọng Nhật local/)).toBeVisible()
  const asset = '**/p11-library-question.wav*'
  await page.route(asset, async (route) => {
    const upstream = await route.fetch()
    const original = await upstream.body()
    original[original.length - 1] ^= 1
    await route.fulfill({ response: upstream, body: original })
  })
  await page.getByRole('button', { name: 'Nạp audio mẫu' }).click()
  await expect(page.getByText(/Chưa nạp được audio đã xác minh/)).toBeVisible()
  await expect(page.locator('audio')).toHaveCount(0)
  await page.unroute(asset)
  await page.getByRole('button', { name: 'Nạp audio mẫu' }).click()
  await expect(page.getByText('Đã nạp audio cho phiên này.')).toBeVisible()
  const first = await page.locator('audio').getAttribute('src')
  await context.setOffline(true)
  await page.getByLabel('Tốc độ').selectOption('0.75')
  await page.getByRole('checkbox', { name: 'Shadowing' }).check()
  await page.getByRole('button', { name: 'Phát lại câu' }).click()
  await expect.poll(() => page.locator('audio').evaluate((node: HTMLAudioElement) => node.currentTime)).toBeGreaterThan(0)
  expect(await page.locator('audio').evaluate((node: HTMLAudioElement) => node.playbackRate)).toBe(0.75)
  await expect(page.getByText('明日は図書館へ行きますか。', { exact: true })).toHaveCount(0)
  await page.getByLabel('Câu tiếng Nhật nghe được').fill('あしたはとしょかんへいきますか。')
  await page.getByRole('button', { name: 'Đối chiếu' }).click()
  await expect(page.getByText('Khớp một đáp án trong mẫu.')).toBeVisible()
  await expect(page.getByText('明日は図書館へ行きますか。', { exact: true })).toBeVisible()
  await page.getByRole('combobox', { name: 'Câu', exact: true }).selectOption('1')
  await expect(page.locator('audio')).not.toHaveAttribute('src', first!)
  await page.getByRole('combobox', { name: 'Transcript', exact: true }).selectOption('tap')
  await page.getByRole('button', { name: 'Hiện transcript' }).click()
  await expect(page.getByText('はい、午後に行きます。', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Phát lại câu' }).click()
  await expect.poll(() => page.locator('audio').evaluate((node: HTMLAudioElement) => node.currentTime)).toBeGreaterThan(0)
  await page.screenshot({ path: info.outputPath('e07-offline-listening.png'), fullPage: true })
})

test('E07 uses only temporary fake-mic playback and gives writing feedback from approved strings', async ({ page, context }, info) => {
  await context.grantPermissions(['microphone'])
  await page.addInitScript(() => {
    const media = navigator.mediaDevices
    const original = media.getUserMedia.bind(media)
    const streams: MediaStream[] = []
    Object.defineProperty(window, 'e07FixtureStreams', { value: streams })
    media.getUserMedia = async (settings) => {
      const stream = await original(settings)
      streams.push(stream)
      return stream
    }
  })
  await page.goto('/hoc/ky-nang?ky-nang=noi')
  const network: string[] = []
  page.on('request', (request) => {
    if (/^https?:/.test(request.url()) && (request.method() !== 'GET' || ['fetch', 'xhr'].includes(request.resourceType()))) {
      network.push(request.method())
    }
  })
  await page.getByRole('button', { name: 'Ghi âm tạm' }).click()
  await expect(page.getByText(/Đang ghi âm/)).toBeVisible()
  await page.getByRole('button', { name: 'Dừng và giữ để nghe' }).click()
  const recording = page.getByLabel('Bản ghi tạm')
  await expect(recording).toHaveAttribute('src', /^blob:/)
  const saved = (await recording.getAttribute('src'))!
  expect(await recording.evaluate(async (audio: HTMLAudioElement) => {
    await audio.play()
    return audio.paused
  })).toBe(false)
  await page.getByRole('button', { name: 'Lượt tiếp' }).click()
  await expect(recording).toHaveCount(0)
  expect(await page.evaluate(async (url) => {
    try { await fetch(url); return true } catch { return false }
  }, saved)).toBe(false)
  expect(await page.evaluate(() => (window as unknown as { e07FixtureStreams: MediaStream[] }).e07FixtureStreams
    .flatMap((stream) => stream.getTracks().map((track) => track.readyState)))).toEqual(['ended'])
  expect(network).toEqual([])

  await page.getByRole('link', { name: 'Viết', exact: true }).click()
  const input = page.getByLabel('Câu bạn viết')
  const exercise = page.getByLabel('Dạng luyện viết')
  await input.fill('ネコ')
  await page.getByRole('button', { name: 'Đối chiếu' }).click()
  await expect(page.getByText('Khớp một đáp án trong mẫu.')).toBeVisible()
  await exercise.selectOption('kanji')
  await input.fill('猫')
  await page.getByRole('button', { name: 'Đối chiếu' }).click()
  await expect(page.getByText('Khớp một đáp án trong mẫu.')).toBeVisible()
  await exercise.selectOption('translation')
  await input.fill('あしたはやすみます。')
  await page.getByRole('button', { name: 'Đối chiếu' }).click()
  await expect(page.getByText('Khớp một đáp án trong mẫu.')).toBeVisible()
  await exercise.selectOption('sentence')
  await input.fill('図書館へ行きましょう。')
  await page.getByRole('button', { name: 'Đối chiếu' }).click()
  await expect(page.getByText(/Chưa chấm được câu này/)).toBeVisible()
  await page.screenshot({ path: info.outputPath('e07-writing.png'), fullPage: true })
})
