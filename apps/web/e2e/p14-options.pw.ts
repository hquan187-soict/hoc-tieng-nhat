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

// Serve the tiny validated WAV inline with the authenticated fixture, never on a public audio route.
async function listeningDemo() {
  const source = makeFixtureRelease(9)
  const draft = source.manifest.sets[0].draft
  const store = fixtureReleaseStore()
  await store.activate(fixtureCandidate(9, source.packs.map(p => JSON.parse(p.payload).entries),
    [{ ...draft, id:'demo', revision:'r4', items:[draft.items[0], draft.items[1], draft.items[3]] }],
    source.media), 0)
  const release = store.read()!
  const bytes = store.audio(9, 'test-tone')!
  release.sets[0].items[2].recording = 'data:audio/wav;base64,' + Buffer.from(bytes).toString('base64')
  return release
}

for (const withTone of [false, true]) test(withTone ? 'owner-plays-tone through App' :
  'owner-opens-demo through App on isolated loopback', async ({page}) => {
  const store = fixtureReleaseStore()
  const vector = vectors[0]
  await store.activate(candidate(vector), 0)
  const session = { ownerId: crypto.randomUUID(), access: 'owner', accessToken: crypto.randomUUID() }
  const tone = withTone ? await listeningDemo() : undefined
  const primary = session.ownerId
  let useTone = withTone
  let reads = 0
  const server = await createServer({
    configFile: false, envDir: false, publicDir: false, mode: 'p14-demo',
    server: {host: '127.0.0.1', port: 41000 + Math.floor(Math.random()*8000), strictPort: true, hmr: false},
    plugins: [{name: 'single-owner-demo', configureServer(vite) {
      vite.middlewares.use('/__local/p14-demo', (req, res) => {
        if (req.method !== 'GET' || req.headers.authorization !== 'Bearer ' + session.accessToken) {
          res.writeHead(403).end()
          return
        }
        reads++
        const payload = useTone && session.ownerId === primary ? tone : store.read()
        res.writeHead(200, {'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(payload))
      })
    }}],
  })
  try {
    await server.listen()
    const origin = server.resolvedUrls!.local[0]
    // Intercept before network. No Worker, live credentials, or sync endpoint.
    await page.route('**/*', route => {
      const url = route.request().url()
      if (url.startsWith(origin)) return route.continue()
      if (url === 'http://127.0.0.1:8787/api/v1/auth/login') return route.fulfill({json:session})
      return route.abort()
    })
    const link = (name:string) => page.getByRole('link',{name,exact:true}).first().click()
    const click = (name:string) => page.getByRole('button',{name,exact:true}).click()
    await page.goto(origin)
    await link('Luyện JLPT')
    await expect(page.getByLabel('Chế độ')).toBeVisible()
    const sets = page.getByRole('combobox',{name:'Đề',exact:true})
    await expect(sets).toHaveCount(0)
    expect(reads).toBe(0)
    const login = async () => {
      await link('Cá nhân')
      await page.locator('input[name=email]').fill('demo@fixture.example.invalid')
      await page.locator('input[name=password]').fill('fixture-only')
      await click('Đăng nhập')
      await expect(page.getByRole('button',{name:'Đăng xuất',exact:true})).toBeVisible()
      await link('Luyện JLPT')
      await expect(sets.locator('option')).toHaveText([useTone && session.ownerId === primary ? 'demo · r4' : 'demo · r2'])
    }
    const reload = async () => {
      await page.reload()
      await expect(page.getByLabel('Chế độ')).toBeVisible()
      await expect(sets).toHaveCount(0)
      await expect(page.getByRole('button',{name:/^Tiếp tục/})).toHaveCount(0)
    }
    await login()
    await page.getByLabel('Chế độ').selectOption('full')
    await click('Bắt đầu')
    if (tone) {
      const audio = page.getByLabel('Bản thu câu nghe')
      const transcript = tone.sets[0].items[2].audio!
      for (const name of ['Xanh', 'B']) {
        await page.getByRole('radio',{name,exact:true}).check()
        await click('Lưu và tiếp tục')
      }
      await expect(audio).toBeVisible()
      await expect(page.getByText(transcript,{exact:true})).toHaveCount(0)
      // Click Chromium's native audio control. Space alone may only focus after reload.
      const toggle = () => audio.click({position:{x:24,y:27}})
      const play = async () => {
        await expect(audio).toHaveAttribute('src', tone.sets[0].items[2].recording!)
        await toggle()
        await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => ({
          ended: el.ended, time: el.currentTime, duration: el.duration, error: el.error?.code ?? 0,
        }))).toEqual({ ended:true, time:expect.closeTo(0.25, 3), duration:expect.closeTo(0.25, 3), error:0 })
      }
      await audio.evaluate((el: HTMLAudioElement) => {
        el.playbackRate = 0.25
        el.addEventListener('ended', () => console.log('tone ended', el.currentTime))
      })
      const ended: string[] = []
      page.on('console', msg => { if (msg.text().startsWith('tone ended')) ended.push(msg.text()) })
      await toggle()
      await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => !el.paused && el.currentTime > 0)).toBe(true)
      await toggle()
      await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.paused && !el.ended)).toBe(true)
      await audio.evaluate((el: HTMLAudioElement) => { el.playbackRate = 1 })
      await play()
      await play()
      await expect.poll(() => ended.length).toBe(2)
      await page.getByRole('radio',{name:'A',exact:true}).check()
      await reload()
      session.ownerId = crypto.randomUUID()
      await login()
      await expect(page.getByRole('button',{name:'Bắt đầu'})).toBeEnabled()
      await expect(audio).toHaveCount(0)
      await reload()
      session.ownerId = primary
      useTone = false
      await login()
      await expect(page.getByRole('button',{name:'Bắt đầu'})).toBeEnabled()
      await expect(audio).toHaveCount(0)
      await reload()
      useTone = true
      await login()
      await click('Tiếp tục · Đề đầy đủ · Câu 3')
      await expect(page.getByRole('radio',{name:'A',exact:true})).toBeChecked()
      await expect(page.getByText(transcript,{exact:true})).toHaveCount(0)
      await play()
      await click('Nộp bài')
      await expect(page.getByText('3/3 câu đúng',{exact:true})).toBeVisible()
      await expect(page.getByText(transcript,{exact:true})).toBeVisible()
      await reload()
      await login()
      await expect(page.getByRole('button',{name:'Bắt đầu'})).toBeEnabled()
      const attempts = await page.evaluate(async id => {
        const {readWorkspace} = await import('/src/workspace.ts')
        const state = await readWorkspace(id)
        return Object.values(state.evaluation).map((s:any) => s.attempts.map((a:any) => a.mockAnswer))
      }, primary)
      expect(attempts).toEqual([tone.sets[0].items.map((item,i) => ({
        revision:'9/demo/r4/'+item.id, selected:[1,1,0][i],
      }))])
      console.log(origin, 'demo r4', tone.tracks[0].sha256, ended, 'pause/replay, restored Q3 A, transcript after submit, 3/3 once')
      return
    }
    const options = page.locator('fieldset label')
    await expect(options).toHaveText(vector.items[0].options)
    await page.getByRole('radio',{name:'D',exact:true}).check()
    await click('Lưu và tiếp tục')
    await expect(options).toHaveText(vector.items[1].options)
    await page.getByRole('radio',{name:'B',exact:true}).check()
    await reload()
    const original = session.ownerId
    session.ownerId = crypto.randomUUID()
    // A separate synthetic profile has only an unrelated revision's draft.
    await page.evaluate(async id => {
      const {writeWorkspace} = await import('/src/workspace.ts')
      await writeWorkspace(id, (state: object) => ({ ...state, demoDraft: {
        key: JSON.stringify([id,8,'demo','r3']), id: crypto.randomUUID(), mode:'full', skill:'recall', index:0,
      } }))
    }, session.ownerId)
    await login()
    await expect(page.getByRole('button',{name:'Bắt đầu'})).toBeEnabled()
    await reload()
    session.ownerId = original
    await login()
    await click('Tiếp tục · Đề đầy đủ · Câu 2')
    await expect(options).toHaveText(vector.items[1].options)
    await expect(page.getByRole('radio',{name:'B',exact:true})).toBeChecked()
    await click('Bỏ qua câu')
    await expect(options).toHaveText(vector.items[2].options)
    await expect(page.getByRole('radio',{checked:true})).toHaveCount(0)
    await page.getByRole('radio',{name:'B',exact:true}).check()
    await click('Nộp bài')
    await expect(page.getByText('2/3 câu đúng',{exact:true})).toBeVisible()
    await expect(page.getByText('C · Đã bỏ qua',{exact:true})).toBeVisible()
    await reload()
    await login()
    await expect(page.getByRole('button',{name:'Bắt đầu'})).toBeEnabled()
    expect(reads).toBe(4)
    const events = await page.evaluate(async id => {
      const {readWorkspace} = await import('/src/workspace.ts')
      const state = await readWorkspace(id)
      return { draft: state.demoDraft, sessions: Object.values(state.evaluation).map((s:any) =>
        s.attempts.map((a:any) => a.mockAnswer)) }
    }, original)
    expect(events.draft).toBeUndefined()
    expect(await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('p14:pick:')))).toEqual([])
    expect(events.sessions).toEqual([vector.items.map((item,i) => ({
      revision: '7/demo/r2/'+item.id, selected: [3,null,1][i],
    }))])
    console.log(origin, 'guest + other owner hidden; Q2 B restored; D/skip/B; one session, 3 attempts, no draft')
  } finally { await server.close() }
})
