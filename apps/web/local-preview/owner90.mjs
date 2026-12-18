// Invoked by scripts/p14_owner_preview.py from apps/web. No dev filesystem server.
import { build } from 'vite'
import { chromium } from '@playwright/test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const mode = process.argv[2]
const url = 'http://127.0.0.1:5173'
const path = '/__local/owner90'
const root = '../../build/p14-m2-42ab685/app90-r1/'

async function bundles() {
  for (const local of [false, true]) {
    const result = await build({
      mode: local ? 'p14-owner' : 'production', envDir: false, publicDir: false, logLevel: 'error',
      build: { outDir: process.argv[3], write: local, emptyOutDir: false },
    })
    const js = result.output.filter(f => f.type === 'chunk').map(f => f.code).join('\n')
    for (const marker of [path, '/tra-cuu-mau']) assert.equal(js.includes(marker), local)
    assert(!js.includes('n3-vocab-1440740'))
    console.log(local ? 'Local route enabled' : 'Default build: lookup absent', 'sample ID absent')
  }
}

// Only read the disposable browser's progress stores, never the session store.
async function progress(page) {
  return page.evaluate(async () => {
    const read = (name, store) => new Promise((resolve, reject) => {
      const request = indexedDB.open(name)
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const db = request.result
        const all = db.transaction(store).objectStore(store).getAll()
        all.onsuccess = () => resolve(all.result)
        all.onerror = () => reject(all.error)
        db.close()
      }
    })
    return Promise.all([read('htn-web-workspace', 'profiles'), read('htn-review-sync', 'accounts')])
  })
}

async function inspect() {
  const browser = await chromium.launch({ headless: mode === '--smoke' })
  try {
    const ctx = await browser.newContext({ viewport: {width: 1280, height: 850} })
    await ctx.addCookies([{name: 'preview', value: readFileSync(0,'utf8').split('=')[1],
      domain:'127.0.0.1', path, httpOnly:true, sameSite:'Strict'}])
    const p = await ctx.newPage()
    p.setDefaultTimeout(10000)
    const errors = [], reads = []
    p.on('pageerror', e => errors.push(e.name))
    p.on('response', r => {
      if (r.url() === url + path) reads.push(r.status())
      if (r.status() >= 400) errors.push(new URL(r.url()).pathname)
    })
    await p.route('**/*', r => [url, 'http://127.0.0.1:8787'].includes(new URL(r.request().url()).origin)
      ? r.continue() : r.abort())
    const link = name => p.getByRole('link', { name, exact:true }).first()
    const lookup = link('Tra cứu mẫu')
    await p.goto(url + '/tra-cuu-mau')
    await p.getByText('Không tìm thấy trang').waitFor()
    assert.equal(await lookup.count(),0)
    assert.deepEqual(reads,[])
    const logout = p.getByRole('button',{name:'Đăng xuất',exact:true})
    const login = async () => {
      await link('Cá nhân').click()
      await p.locator('input[name=email]').fill('p09@fixture.example.invalid')
      await p.locator('input[name=password]').fill('fixture-only')
      await p.getByRole('button',{name:'Đăng nhập',exact:true}).click()
      await logout.waitFor()
      await p.waitForFunction(() => ![...document.querySelectorAll('button')].find(b=>b.textContent==='Đăng xuất')?.disabled)
    }
    await login()
    const initial = await progress(p)
    await lookup.click()
    const all = p.locator('.lookup-results article')
    await all.first().waitFor()
    const expanded = Boolean(process.argv[3])
    const rows = JSON.parse(readFileSync(process.argv[3] || root+'candidate.json'))
    if (expanded && mode === '--open') {
      await p.getByText(rows.length+' / '+rows.length+' mục',{exact:true}).waitFor()
      assert.deepEqual(reads,[200])
      assert.deepEqual(errors,[])
      console.log('Owner lookup',rows.length,'Đóng tab để dừng phiên xem.')
      await p.waitForEvent('close',{timeout:0})
      return
    }
    if (expanded) {
      const counts = {N5:[800,100],N4:[243,200],N3:[795,366]}
      assert.equal(rows.length,2504)
      const count = n => p.getByText(n+' / 2504 mục',{exact:true}).waitFor()
      await count(2504)
      const level = p.getByRole('combobox',{name:'Cấp',exact:true})
      const kind = p.getByRole('combobox',{name:'Loại',exact:true})
      const search = p.getByRole('searchbox')
      for(const [l,[v,k]] of Object.entries(counts)){
        await level.selectOption(l)
        await count(v+k)
        await kind.selectOption('kanji')
        await count(k)
        await kind.selectOption('vocabulary')
        await count(v)
        await kind.selectOption('')
      }
      await level.selectOption('')
      const shown = []
      for(let i=0;i<rows.length;i+=90){
        if(i) await p.getByRole('button',{name:'Trang sau'}).click()
        await p.locator('#'+rows[i].id).waitFor()
        shown.push(...await all.evaluateAll(cards=>cards.map(c=>[c.id,c.querySelector('h2').firstChild.textContent.trim(),
          c.querySelector('span').textContent,c.querySelector('p').textContent,JSON.parse(c.querySelector('pre').textContent)])))
      }
      assert.deepEqual(shown,rows.map(r=>[r.id,r.text,r.reading,r.meaningVi,{source:r.source,levelSource:r.levelSource}]))
      for (const [literal,kana,labels] of [
        ['建','たてる',['たてる','たて','-だて (hậu tố)','たつ','-だ.て']],
        ['目','ま-',['め','-め (hậu tố)','ま- (tiền tố)']],
        ['整','ととのえる',['ととのえる','ととのう']],
        ['歩','あるく',['あるく','あゆむ']],
        ['買','かう',['かう']],
      ]) {
        const target = rows.find(r=>r.kind==='kanji' && r.text===literal)
        await search.fill(kana)
        const card = p.locator('#'+target.id)
        await card.getByText('Âm khác trong nguồn',{exact:true}).click()
        const text = await card.innerText()
        for (const label of labels) assert(text.includes(label),label)
      }
      console.log('Kanji readings: 建 目 整 歩 買 with okurigana and affix markers')
      await search.fill('店頭')
      await count(1)
      assert((await all.locator('aside').innerText()).includes('tại cửa hàng'))
      await p.reload()
      // The owner session lives in React state. Reload must hide the route until sign-in.
      await p.getByText('Không tìm thấy trang').waitFor()
      assert.equal(await lookup.count(),0)
      assert.equal(await all.count(),0)
      assert.deepEqual(reads,[200])
      assert.deepEqual(await progress(p),initial)
      await login()
      await lookup.click()
      await count(2504)
      assert.deepEqual(await progress(p),initial)
      console.log('All 2504 cards exact, level/kind, last page -> 店頭, reload, no IDB progress changes')
    } else {
      assert.equal(rows.length,90)
      const shown = await all.evaluateAll(cards=>cards.map(c=>[c.id,c.querySelector('h2').firstChild.textContent.trim(),
        c.querySelector('span').textContent,c.querySelector('p').textContent,JSON.parse(c.querySelector('pre').textContent)]))
      assert.deepEqual(shown,rows.map(r=>[r.id,r.text,r.reading,r.meaningVi,{source:r.source,levelSource:r.levelSource}]))
      const level=p.getByRole('combobox',{name:'Cấp',exact:true}), kind=p.getByRole('combobox',{name:'Loại',exact:true})
      for (const l of ['N5','N4','N3']) {
        await level.selectOption(l)
        assert.equal(await all.count(),30)
        await kind.selectOption('kanji')
        assert.equal(await all.count(),6)
        await kind.selectOption('')
      }
      const search=p.getByRole('searchbox')
      for(const term of ['てんとう','phia truoc cua hang','店頭']){
        await search.fill(term)
        await p.locator('#n3-vocab-1440740').waitFor()
      }
      assert.equal(await all.count(),1)
      assert((await all.locator('aside').innerText()).includes('tại cửa hàng'))
      await all.locator('summary').first().click()
      await all.locator('summary').last().click()
      assert(await all.locator('pre').isVisible())
      await all.locator('summary').last().click()
      assert.equal(p.url(),url+'/tra-cuu-mau')
      if(mode==='--smoke') {
        await p.setViewportSize({width:390,height:844})
        assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
        await p.setViewportSize({width:1280,height:850})
      }
    }
    await link('Cá nhân').click()
    await lookup.click()
    await all.first().waitFor()
    assert.equal(await all.count(),90)
    assert.equal(await p.getByRole('searchbox').inputValue(),'')
    assert.deepEqual(await progress(p),initial)
    assert.deepEqual(reads,expanded ? [200,200,200] : [200,200])
    assert.deepEqual(errors,[])
    console.log('Guest hidden, owner reads', reads, 'Reopen: no IDB progress changes.')
    if(mode==='--open'){
      console.log('Đóng tab để dừng phiên xem.')
      await p.waitForEvent('close',{timeout:0})
    } else {
      await link('Cá nhân').click()
      const done = p.waitForResponse(r => r.url().endsWith('/api/v1/auth/logout') && r.request().method()==='POST')
      await logout.click()
      assert.equal((await done).status(),204)
      assert.deepEqual(errors,[])
      await p.getByRole('button',{name:'Đăng nhập',exact:true}).waitFor()
      assert.equal(await lookup.count(),0)
      console.log('Logout 204, navigation hidden, no browser errors')
    }
  } finally { await browser.close() }
}
if(mode==='--build') await bundles()
else if(['--smoke','--open'].includes(mode)) await inspect()
else throw Error('Use the local Python runner')
