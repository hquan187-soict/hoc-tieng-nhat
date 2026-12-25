import { deepStrictEqual } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { expect, type Page } from '@playwright/test'
import type { ContentEntry } from '@htn/content'
import { areas } from '../src/nav'

export const ownerId = '81000000-0000-4000-8000-000000000001'
const sessionId = '82000000-0000-4000-8000-000000000001'
export const fixtureIssuer = 'http://127.0.0.1:54321/auth/v1'
const claims = { iss: fixtureIssuer, aud: 'authenticated', sub: ownerId, session_id: sessionId, role: 'authenticated', aal: 'aal2' }
export const sessionFixture = `fixture.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.fixture`
const sqlJSON = (data: unknown) => `convert_from(decode('${Buffer.from(JSON.stringify(data)).toString('base64')}','base64'),'UTF8')::jsonb`

function sql(query: string) {
  const container = process.env.HTN_E2E_DB_CONTAINER
  if (!container || !/^supabase_db_htn-verify-[A-Za-z0-9]+$/.test(container)) {
    throw new Error('Playwright requires the disposable local database created by pnpm verify.')
  }
  return execFileSync('docker', ['exec', '-i', container, 'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'postgres'], {
    input: query, encoding: 'utf8', timeout: 8_000,
  }).trim()
}

function invoke(expression: string) {
  const result = sql(`SET ROLE authenticated; SET request.jwt.claims = '${JSON.stringify(claims)}'; SELECT ${expression};`)
  return result ? JSON.parse(result) : null
}

export function publishFixture() {
  const entries: ContentEntry[] = JSON.parse(readFileSync(new URL('../../../packages/content/fixtures/p06-exercises.json', import.meta.url), 'utf8'))
  const longQuestion = entries[0].questions!.find(({ kind }) => kind === 'jp-vn')!
  longQuestion.prompt += ' Đây là bài luyện giả về một nhân vật vẽ một con vật cho cuốn truyện của mình. ' +
    'Trong bản phác thảo, con vật có chiếc đuôi dài và đôi tai nhọn. Khi bạn của nhân vật hỏi đã gặp nó ở đâu, ' +
    'người vẽ giải thích rằng nó chỉ xuất hiện trong câu chuyện. Cả hai đọc tên nhân vật trong bản phác thảo, ' +
    'rồi quyết định giữ nguyên tên đó khi viết đoạn mở đầu. Hãy trả lời bằng cụm từ tiếng Việt tương ứng.'
  longQuestion.hints[0] += ' Đọc tên ở đầu câu và chú ý rằng con vật trong truyện chỉ do người vẽ nghĩ ra. ' +
    'Tên cần giải thích có hai phần. Một phần chỉ loài vật, còn phần kia cho biết nó xuất phát từ trí tưởng tượng. ' +
    'Đọc lại tình huống trong câu hỏi, viết phần nháp để kiểm tra bạn đã giữ đúng cả hai ý, rồi tiếp tục khi đã sẵn sàng.'
  const grammar = structuredClone(entries[2])
  Object.assign(grammar, {
    id: 'p07-fixture-grammar-compare', text: '起きます', readings: ['おきます'], romaji: ['okimasu'],
    formation: '起きる → 起きます', relatedIds: [], questions: [],
    senses: [{ id: 'p07-fixture-awake', unitId: 'p07-fixture-awake-unit', meaningKey: 'get-up-fixture', meaning: 'Thức dậy' }],
  })
  entries.push(grammar)
  const kanji = entries[1]
  for (const [name, text, reading, romaji, meaning] of [
    ['bird', '鳥', 'とり', 'tori', 'Ký tự mẫu cho thẻ chim'],
    ['dog', '犬', 'いぬ', 'inu', 'Ký tự mẫu cho thẻ chó'],
  ]) {
    const id = 'p09-fixture-kanji-' + name
    entries.push({ ...kanji, id, text, readings: [reading], romaji: [romaji],
      senses: [{ id: id + '-sense', unitId: id + '-unit', meaningKey: name + '-fixture', meaning }],
    })
  }
  sql(`INSERT INTO auth.users(id) VALUES ('${ownerId}') ON CONFLICT DO NOTHING;
    INSERT INTO auth.sessions(id,user_id) VALUES ('${sessionId}','${ownerId}') ON CONFLICT DO NOTHING;
    INSERT INTO htn_private.account_access(user_id,is_admin,is_owner) VALUES ('${ownerId}',true,true) ON CONFLICT DO NOTHING;`)
  if (invoke('to_json(public.htn_content_owner())') !== true) throw new Error('Fixture owner unavailable')
  const candidate = invoke(`public.htn_content_admin(${sqlJSON({ action: 'import', entries })})`)
  if (candidate.draftId) {
    const { draftId } = candidate
    const approval = invoke(`public.htn_content_admin(${sqlJSON({ action: 'approve', draftId })})`)
    if (!approval.approved) throw new Error('Fixture did not approve')
    const published = invoke(`public.htn_content_admin(${sqlJSON({ action: 'publish', draftId })})`)
    if (!published.version) throw new Error('Fixture did not publish')
  } else {
    deepStrictEqual(candidate, { added: 0, updated: 0, removed: 0, unchanged: entries.length })
  }
  const pack = invoke('public.htn_content_pack()')
  deepStrictEqual(JSON.parse(pack.payload).entries, entries)
}

export function recordedReviews(): number {
  return Number(sql(`SELECT count(*) FROM public.review_event WHERE owner_id = '${ownerId}';`))
}

export async function openOwnerSection(page: Page, name: string) {
  await page.goto('/ca-nhan')
  await page.getByLabel('Email', { exact: true }).fill('learner@example.invalid')
  await page.getByLabel('Mật khẩu', { exact: true }).fill('synthetic-input')
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
  await expect(page.getByText('Đã đăng nhập.')).toBeVisible()
  await openSection(page, name)
}

/** Opens a page by its menu name, going through the area that holds its tab. */
export async function openSection(page: Page, name: string) {
  const area = areas.find(({ label, tabs }) => label === name || tabs.some((tab) => tab.label === name))
  if (!area) throw new Error('No menu entry called ' + name)
  await page.getByRole('navigation', { name: 'Điều hướng chính' }).getByRole('link', { name: area.label, exact: true }).click()
  if (area.label !== name) await page.getByRole('navigation', { name: 'Trong mục' }).getByRole('link', { name, exact: true }).click()
  if (name === 'Ôn tập') await openFolds(page)
}

/** Everything below the review board is folded. */
async function openFolds(page: Page) {
  await page.locator('details.fold').first().waitFor()
  await page.locator('details.fold').evaluateAll((folds) => folds.forEach((fold) => { (fold as HTMLDetailsElement).open = true }))
}

/** The full review history is folded, so tests that read it open it first. */
export async function openHistory(page: Page) {
  await page.getByText('Xem từng mục', { exact: true }).click()
}

export async function connectFixture(page: Page) {
  const cors = { 'Access-Control-Allow-Origin': 'http://127.0.0.1:5197',
    'Access-Control-Allow-Headers': 'authorization,content-type', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' }
  await page.route('http://127.0.0.1:8787/api/v1/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url())
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
    function reply(json: unknown, status = 200) { return route.fulfill({ json, status, headers: cors }) }
    if (path.pathname === '/api/v1/auth/login') return reply({ ownerId, accessToken: sessionFixture, access: 'owner' })
    if (request.headers().authorization !== `Bearer ${sessionFixture}`) return reply({ code: 'AUTH_REQUIRED' }, 401)
    if (path.pathname === '/api/v1/content') return reply(invoke('public.htn_content_pack()'))
    const version = path.pathname.match(/^\/api\/v1\/content\/([0-9]+)$/)?.[1]
    if (version) return reply(invoke(`public.htn_content_pack(${Number(version)})`))
    if (path.pathname === '/api/v1/auth/logout') return reply({})
    if (path.pathname === '/api/v1/sync/notebook') return reply(invoke(
      `(SELECT public.htn_notebook_exchange((p->>'cursor')::bigint,p->'operations')
        FROM (SELECT ${sqlJSON(request.postDataJSON())} AS p) fixture)`))
    if (path.pathname === '/api/v1/sync/push') {
      return reply(invoke(`(SELECT public.htn_sync_push((p->>'deviceId')::uuid,(p->>'batchId')::uuid,p->'events')
        FROM (SELECT ${sqlJSON(request.postDataJSON())} AS p) fixture)`))
    }
    if (path.pathname === '/api/v1/sync/pull') {
      return reply(invoke(`(SELECT public.htn_sync_read((p->>'cursor')::uuid,false,(p->>'retained')::boolean)
        FROM (SELECT ${sqlJSON(Object.fromEntries(path.searchParams))} AS p) fixture)`))
    }
    return reply({ code: 'FIXTURE_ROUTE_NOT_FOUND' }, 404)
  })
}
