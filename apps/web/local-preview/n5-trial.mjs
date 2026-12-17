// Separate web entry. The temporary server only serves this build and the checked owner endpoint.
import { build } from 'vite'
import { chromium, expect } from '@playwright/test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { tmpdir } from 'node:os'

const mode = process.argv[2]
const origin = 'http://127.0.0.1:5173'
const endpoint = '/__local/n5-practice'
if (mode === '--build') {
  assert.match(process.env.VITE_TRIAL_PIN, /^[0-9a-f]{64}$/)
  const result = await build({
    mode: 'p14-trial', envDir: false, publicDir: false, logLevel: 'error',
    plugins: [{name:'trial-entry', transformIndexHtml:{order:'pre',handler(html) {
      return html.replace('/src/main.tsx','/src/N5Trial.tsx')
    }}}],
    build: {outDir:process.argv[3], emptyOutDir:false},
  })
  const js = result.output.filter(x=>x.type==='chunk').map(x=>x.code).join('\n')
  assert(js.includes(endpoint) && js.includes(process.env.VITE_TRIAL_PIN))
  assert(!js.includes('N5-CAND-V01') && !js.includes('/sync/push'))
} else {
  const smoke = mode === '--smoke'
  assert(smoke || mode === '--open')
  const profile = smoke ? mkdtempSync(resolve(tmpdir(),'n5-trial-')) : resolve('../../build/p14-n5-trial-browser')
  const cookie = readFileSync(0,'utf8').split('=')[1]
  const calls = [], errors = [], localWrites = []
  let ctx, bank
  async function open() {
    ctx = await chromium.launchPersistentContext(profile, {headless:smoke, viewport:{width:1000,height:920}})
    await ctx.addCookies([{name:'preview', value:cookie, domain:'127.0.0.1', path:endpoint, httpOnly:true, sameSite:'Strict'}])
    await ctx.route('**/*', route => {
      const url = new URL(route.request().url())
      if (url.origin === origin) {
        if (route.request().method() !== 'GET' || url.search) localWrites.push(url.pathname)
        return route.continue()
      }
      calls.push(url.pathname)
      return url.origin === 'http://127.0.0.1:8787' && ['/api/v1/auth/login','/api/v1/auth/logout'].includes(url.pathname)
        ? route.continue() : route.abort()
    })
    const p = ctx.pages()[0] ?? await ctx.newPage()
    p.on('pageerror', e => errors.push(e.name))
    await p.goto(origin+'/luyen-thu-n5')
    await expect(p.getByRole('radio')).toHaveCount(0)
    if (smoke && !calls.length) {
      const guest = await p.evaluate(async path => {
        const response = await fetch(path, {cache:'no-store'})
        return [response.status, (await response.text()).length]
      }, endpoint)
      assert.deepEqual(guest, [401,0])
      console.log('Chromium guest 401 empty, no choices')
    }
    const response = p.waitForResponse(r=>r.url()===origin+endpoint)
    await p.getByText('Mở phiên thử',{exact:true}).click()
    const loaded = await response
    assert.equal(loaded.status(),200)
    if (smoke) bank = (await loaded.json())[2]
    await expect(p.getByRole('heading',{name:'Lịch sử trên máy'})).toBeVisible()
    return p
  }
  try {
    let p = await open()
    if (!smoke) {
      console.log('Luyện N5 trên máy · Đóng tab để dừng.')
      await p.waitForEvent('close',{timeout:0})
    } else {
      const submit = () => p.getByText('Nộp câu',{exact:true}).click()
      const radio = name => p.getByRole('radio',{name,exact:true})
      const original = () => p.getByRole('button',{name:'10 câu · Bản cũ',exact:true}).click()
      const extended = () => p.getByRole('button',{name:'30 câu',exact:true}).click()
      const third = () => p.getByRole('button',{name:bank.pack.rows.length+' câu',exact:true}).click()
      const saved = pin => p.evaluate(suffix => {
        const keys = Object.keys(localStorage).filter(k => k.startsWith('n5-trial/') && k.endsWith('/'+suffix))
        if (keys.length !== 1) throw Error('Missing or duplicate scoped progress')
        return localStorage.getItem(keys[0])
      },pin)
      const oldPin = '76d6fbb4c2c2d645388772991edeebdd0e2f58b16ad9816083895b4a3d2807f9'
      await expect(p.getByText('Câu 1 / 30')).toBeVisible()
      await original()
      await expect(p.getByText('Nộp câu',{exact:true})).toBeDisabled()
      await expect(p.getByText(/JMdict · © James William Breen/)).toBeVisible()
      await radio('buổi sáng').check()
      await submit()
      await expect(p.getByRole('status')).toContainText('Đúng · 朝')
      await radio('ngày mai').check()
      await expect(p.getByText('Đã lưu nháp trên máy.')).toBeVisible()
      const prior = await saved(oldPin)
      let thirdDraft
      if (bank) {
        await third()
        const [first,second] = bank.pack.rows
        await expect(p.getByRole('heading',{name:first.prompt})).toBeVisible()
        await expect(p.getByRole('radio')).toHaveCount(3)
        await radio(first.meaning).check()
        await submit()
        await expect(p.getByRole('status')).toContainText('Đúng · '+first.word)
        await radio(second.options.find(v=>v!==second.meaning)).check()
        thirdDraft = await saved(bank.pin)
      }
      await extended()
      await expect(p.getByText('Chưa nộp câu nào.')).toBeVisible()
      const answers = ['buổi sáng','buổi tối, ban đêm','hôm nay','ngày mai','mỗi ngày','trường học','ga tàu',
        'cửa hàng, quán','nhà, nơi ở','căn phòng','người bạn, bạn bè','người dạy học','bố','mẹ','trẻ em, con',
        'nước','trà','bánh mì','sách','bàn học hoặc làm việc','ăn','uống','đi, di chuyển đến','đến, tới',
        'trở về','đọc','viết','mua','to, lớn','nhỏ, bé']
      const complete = async list => {
        for (const answer of list) {
          await radio(answer).check()
          await submit()
        }
      }
      await complete(answers.slice(0,10))
      await radio(answers[10]).check()
      await expect(p.getByText('Đã lưu nháp trên máy.')).toBeVisible()
      await ctx.close()
      p = await open()
      await expect(p.getByText('Câu 11 / 30')).toBeVisible()
      await expect(radio(answers[10])).toBeChecked()
      assert.equal(await saved(oldPin),prior)
      if (bank) {
        await third()
        assert.equal(await saved(bank.pin),thirdDraft)
        const second = bank.pack.rows[1]
        await expect(radio(second.options.find(v=>v!==second.meaning))).toBeChecked()
        await submit()
        await expect(p.getByRole('status')).toContainText('Chưa đúng · '+second.word)
      }
      await original()
      await expect(radio('ngày mai')).toBeChecked()
      await expect(p.getByText('Lượt 1 · 1/1 đúng · Đang làm')).toBeVisible()
      await submit()
      await expect(p.getByRole('status')).toContainText('Chưa đúng · 夜')
      for (const correct of ['hôm nay','ngày mai','mỗi ngày','trường học','ga tàu','cửa hàng, quán','nhà, nơi ở','căn phòng']) {
        await radio(correct).check()
        await submit()
      }
      await expect(p.getByRole('heading',{name:'9/10'})).toBeVisible()
      const finishedOld = await saved(oldPin)
      await extended()
      await expect(radio(answers[10])).toBeChecked()
      await submit()
      await complete(answers.slice(11))
      await expect(p.getByRole('heading',{name:'30/30'})).toBeVisible()
      await ctx.close()
      p = await open()
      await expect(p.getByRole('heading',{name:'30/30'})).toBeVisible()
      assert.equal(await saved(oldPin),finishedOld)
      if (bank) {
        await third()
        await expect(p.getByText('Lượt 1 · 1/2 đúng · Đang làm')).toBeVisible()
        await expect(p.getByRole('heading',{name:bank.pack.rows[2].prompt})).toBeVisible()
        await expect(p.getByText('Nộp câu',{exact:true})).toBeDisabled()
        console.log('Third edition',bank.pack.rows.length,bank.pin,'draft and 1/2 history restored')
      }
      await original()
      await expect(p.getByRole('heading',{name:'9/10'})).toBeVisible()
      await p.getByText('Luyện lại',{exact:true}).click()
      await expect(p.getByText('Lượt 1 · 9/10 đúng')).toHaveCount(1)
      await expect(p.getByRole('radio')).toHaveCount(3)
      assert.deepEqual(await p.evaluate(async()=> (await indexedDB.databases()).map(db=>db.name)),[])
      const logout = p.waitForResponse(r=>r.url().endsWith('/auth/logout') && r.request().method()==='POST')
      await p.getByText('Đóng phiên thử').click()
      assert.equal((await logout).status(),204)
      await expect(p.getByRole('radio')).toHaveCount(0)
      assert.deepEqual(errors,[])
      assert.deepEqual(localWrites,[])
      assert(calls.every(x=>/^\/api\/v1\/auth\/(login|logout)$/.test(x)))
      console.log('PASS owner 200 x3; v1 9/10, v2 30/30; independent drafts and history; no local writes over HTTP; logout 204; sync 0; IndexedDB 0')
    }
  } finally {
    await ctx?.close()
    if (smoke) rmSync(profile,{recursive:true,force:true})
  }
}
