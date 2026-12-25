import { connectFixture, openOwnerSection, publishFixture } from './local-fixture'
import { expect, test } from '@playwright/test'
import type { StudyDraft } from '../src/workspace'

for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }]) {
  test(`guest draft survives a new page without private content at ${viewport.width}px`, async ({ context, page }) => {
    const requests: string[] = []
    await context.route('**/api/v1/**', route => {
      requests.push(new URL(route.request().url()).pathname)
      return route.abort()
    })
    await page.goto('/hoc')
    await expect(page.getByText('Đăng nhập để tải học liệu.')).toBeVisible()
    const draft: StudyDraft = {
      id: 'guest-local-only', title: 'Nháp giả trên máy', version: 7, exam: false,
      questionIds: ['synthetic-a-r1', 'synthetic-b-r2'],
      results: [{ answer: 'あ', outcome: 'correct_independent' }],
      answer: { id: 'local-answer', answer: 'いぬ', hint: 1, romaji: false, order: [] },
      touchedAt: Date.now(), scrollY: 120,
    }
    const modulePath = '/src/workspace.ts'
    await page.evaluate(async ({ modulePath, draft }) => {
      const { writeWorkspace, updateDraft } = await import(modulePath) as typeof import('../src/workspace')
      await writeWorkspace('guest', state => updateDraft(state, draft))
    }, { modulePath, draft })
    await page.close()

    const reopened = await context.newPage()
    await reopened.setViewportSize(viewport)
    await reopened.goto('/hoc?nhap=' + draft.id)
    await expect(reopened.getByRole('heading', { name: draft.title })).toBeVisible()
    await expect(reopened.getByRole('status').filter({ hasText: 'Đăng nhập để tải học liệu.' })).toBeVisible()
    await expect(reopened.getByLabel(/Câu trả lời tiếng/)).toHaveCount(0)
    const readDraft = () => reopened.evaluate(async ({ modulePath, id }) => {
      const { readWorkspace } = await import(modulePath) as typeof import('../src/workspace')
      return (await readWorkspace('guest')).drafts[id]
    }, { modulePath, id: draft.id })
    expect(await readDraft()).toEqual(draft)
    expect(requests).toEqual([])

    // Only now sign in. The owner profile must not take over the guest draft.
    publishFixture()
    await connectFixture(reopened)
    await openOwnerSection(reopened, 'Trang chủ')
    await expect(reopened.getByRole('heading', { name: 'Học liệu chưa chia bài' })).toBeVisible()
    await expect(reopened.getByText('Đang làm dở', { exact: false })).toHaveCount(0)
    expect(await readDraft()).toEqual(draft)
  })
}
