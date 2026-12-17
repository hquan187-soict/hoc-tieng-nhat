import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { createServer } from 'vite'
import { fixtureCandidate, fixtureReleaseRoute, fixtureReleaseStore } from '../local-preview/p14-release.ts'
import { makeFixtureRelease } from '../local-preview/p14-release-fixture.ts'
import { localReleaseConfig } from '../local-preview/vite.p14-release.config.ts'
import type { MockSet } from '../src/jlpt.ts'

type Vector = { version: number; setId: string; setRevision: string; items: (MockSet['items'][number] & { answer: string })[] }
const vectors: Vector[] = JSON.parse(readFileSync(new URL('../../ios/Packages/HTNCore/Fixtures/MockOptions.json', import.meta.url), 'utf8')).snapshots
function candidate({ version, setId, setRevision, items }: Vector) {
  const packs = makeFixtureRelease(2).packs.map(pack => JSON.parse(pack.payload).entries)
  return fixtureCandidate(version, packs, [{ id: setId, revision: setRevision, level: 'N5',
    items: items.map(({ answer, ...q }) => {
      expect(q.options[q.correct]).toBe(answer)
      return { ...q, entryId: 'p14-synthetic-b', explanation: 'fixture' }
    }),
  }], {})
}

test('local mock rejects wrong counts, duplicate options and out-of-range keys', async () => {
  const store = fixtureReleaseStore()
  const valid = candidate(vectors[0])
  await store.activate(valid, 0)
  for (const [options, correct] of [[['A'],0], [['A','B','C','D','E'],0], [['A',' Ａ '],0],
    [['A','B'],2], [['A','B'],-1], [['A','B'],0.5]] as const) {
    const draft = candidate(vectors[1])
    Object.assign(draft.manifest.sets[0].draft.items[0], {options, correct})
    const bad = fixtureCandidate(8, draft.packs.map(p => JSON.parse(p.payload).entries), [draft.manifest.sets[0].draft], {})
    await expect(store.activate(bad, 1)).rejects.toThrow('INVALID_MOCK_ITEM')
    expect(store.read()?.version).toBe(7)
  }
})

test('local mock keeps 4/3/2 order, skips, and restores the selected revision', async ({page}) => {
  const store = fixtureReleaseStore()
  await store.activate(candidate(vectors[0]), 0)
  const config = localReleaseConfig(store)
  const server = await createServer({...config, configFile:false, server:{...config.server,port:0}})
  try {
    await server.listen()
    const address = server.httpServer!.address()
    if (!address || typeof address === 'string') throw Error('No fixture port')
    const origin = 'http://127.0.0.1:' + address.port
    await page.route('**/*', r => r.request().url().startsWith(origin + '/') ? r.continue() : r.abort())
    await page.goto(origin+'/local-preview/p14-release.html')
    const click = (name: string) => page.getByRole('button',{name,exact:true}).click()
    for (const [index, vector] of vectors.entries()) {
      if (index) {
        await store.activate(candidate(vector),1)
        await page.reload()
      }
      await expect(page.getByText('Bản đang dùng '+vector.version+' · 2 pack')).toBeVisible()
      await page.getByLabel('Chế độ').selectOption('full')
      await click('Bắt đầu')
      for (const item of vector.items) {
        await expect(page.locator('fieldset label')).toHaveText(item.options)
        await expect(page.locator('input[type=radio]:checked')).toHaveCount(0)
        if (item.id === 'three') await click('Bỏ qua câu')
        else {
          await page.getByRole('radio',{name:item.answer,exact:true}).check()
          await click(item.id === 'two' ? 'Nộp bài' : 'Lưu và tiếp tục')
        }
      }
      await expect(page.getByText('2/3 câu đúng',{exact:true})).toBeVisible()
    }
    await page.reload()
    const archived = page.getByRole('article',{name:'Đề lưu trữ'})
    for (const version of [7,8]) {
      await click('Mở demo · r'+(version-5)+' · Bản '+version)
      await expect(archived.getByRole('heading')).toHaveText('demo · r'+(version-5)+' · Bản '+version)
      for (const line of ['D · D','C · Đã bỏ qua','B · B']) await expect(archived.getByText(line,{exact:true})).toBeVisible()
    }
    await page.route(origin+fixtureReleaseRoute+'7', r => r.fulfill({status:404}))
    await click('Mở demo · r2 · Bản 7')
    await expect(page.getByText('Chưa tải được đề trong lịch sử.')).toBeVisible()
    await expect(archived).toHaveCount(0)
  } finally { await server.close() }
})
