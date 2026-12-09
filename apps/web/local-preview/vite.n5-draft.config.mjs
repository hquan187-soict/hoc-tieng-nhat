import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig, mergeConfig } from 'vite'
import appConfig from '../vite.config.ts'
import { makeDraftFixture, openDraftStore, validateDraftFixture } from './n5-draft-store.mjs'
import { makeApprovedDraft, validateApprovedDraft } from './n5-approved-draft.mjs'

const approved = process.env.HTN_N5_DRAFT_APPROVED === '54771e3'
const route = approved ? '/preview/n5-draft-approved' : '/preview/n5-draft-fixture'
const host = '127.0.0.1'
const port = approved ? 51955 : 51954
const origin = 'http://' + host + ':' + port
const cookieName = 'htn_n5_fixture_session'

function escapeHtml(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

function render(template, { stage, rows, draftId, status, confirmation = '' }) {
  const mode = approved ? 'N5-CAND r1' : 'fixture'
  const heading = (stage === 'preview' ? 'Xem trước lô ' : 'Bản nháp ') + mode
  const actions = stage === 'preview'
    ? '<button name="action" value="save">Xác nhận tạo nháp</button><a href="' + route + '">Hủy xem trước</a>'
    : '<button name="action" value="preview">Xem trước ' + mode + '</button>'
  const items = rows.map(row => '<li data-draft-item="' + escapeHtml(row.id) + '">' +
    '<div><strong lang="ja">' + escapeHtml(row.text) + '</strong><span lang="ja">' + escapeHtml(row.reading) + '</span></div>' +
    '<p>' + escapeHtml(row.meaning) + '</p><div><span>' + escapeHtml(row.id) + '</span>' +
    '<small>' + escapeHtml(row.key ?? row.source.attribution) + ' · ' + escapeHtml(row.source.license) + '</small></div></li>').join('\n')
  const sources = new Map(rows.map(({ source }) => [source.url, source]))
  const credits = [...sources.values()].map(source => '<li><span>' + escapeHtml(source.name ?? source.attribution) +
    '</span><small>' + escapeHtml(source.url) + '</small><small>' + escapeHtml(source.attribution) +
    '</small><small>' + escapeHtml(source.version) + ' · ' + escapeHtml(source.license) +
    '</small><small>SHA-256 ' + escapeHtml(source.fileSha256) + '</small></li>').join('')
  const terms = approved && rows.length
    ? '<p>' + escapeHtml(rows[0].approvedFields.shared[3]) +
      ' <a href="https://creativecommons.org/licenses/by-sa/4.0/legalcode.en">CC BY-SA 4.0</a> · ' +
      '<a href="https://www.edrdg.org/edrdg/licence.html">Điều khoản EDRDG</a>.</p>' : ''
  return template.replace('%%HEADING%%', () => heading)
    .replace('%%MODE%%', () => approved ? 'Phiên local chỉ lưu nháp 40 mục N5-CAND r1 đã duyệt.' : 'Phiên local dùng dữ liệu fixture.')
    .replace('%%STATUS%%', () => escapeHtml(status))
    .replaceAll('%%DRAFT-ID%%', () => escapeHtml(draftId))
    .replace('%%COUNT%%', () => String(rows.length))
    .replace('%%ACTIONS%%', () => actions)
    .replace('%%CONFIRMATION%%', () => escapeHtml(confirmation))
    .replace('%%SOURCES%%', () => credits ? '<details><summary>Nguồn ' + mode + '</summary><ul class="source-list">' + credits + '</ul>' + terms + '</details>' : '')
    .replace('%%ITEMS%%', () => items)
}

export default defineConfig(({ command, isPreview }) => {
  if (command !== 'serve' || isPreview) throw new Error('N5 draft fixture is development-only.')
  return mergeConfig(appConfig, {
    envDir: false,
    cacheDir: fileURLToPath(new URL('../../../build/p14/n5-draft-' + (approved ? 'approved' : 'fixture') + '-vite', import.meta.url)),
    server: { host, port, strictPort: true, hmr: false },
    plugins: [{
      name: 'htn-p14-n5-draft-fixture',
      configResolved(config) {
        assert.equal(config.server.host, host)
        assert.equal(config.server.port, port)
      },
      configureServer(server) {
        // These opaque sessions are issued only by the disposable fixture runner.
        const admin = process.env.HTN_N5_DRAFT_TEST_AAL2
        const limited = process.env.HTN_N5_DRAFT_TEST_AAL1
        assert.match(admin ?? '', /^[a-f0-9]{64}$/)
        assert.match(limited ?? '', /^[a-f0-9]{64}$/)
        assert.notEqual(admin, limited)
        const batch = approved ? makeApprovedDraft() : makeDraftFixture()
        const validate = approved ? candidate => validateApprovedDraft(candidate, batch) : validateDraftFixture
        validate(batch)
        const store = openDraftStore(process.env.HTN_N5_DRAFT_TEST_DB, { approved, validate })
        const mode = approved ? 'N5-CAND r1' : 'fixture'
        let confirmation = ''
        const template = readFileSync(new URL('./n5-draft-fixture.html', import.meta.url), 'utf8').replace('%%ROUTE%%', route)

        server.middlewares.use((request, response, next) => {
          if (request.url?.split('?', 1)[0] !== route) return next()
          void (async () => {
            const session = request.headers.cookie?.split(';').map(value => value.trim())
              .find(value => value.startsWith(cookieName + '='))?.slice(cookieName.length + 1)
            if (request.headers.host !== origin.slice('http://'.length)) return response.writeHead(403).end()
            if (session === limited) return response.writeHead(403).end()
            if (session !== admin) return response.writeHead(401).end()
            if (request.method !== 'GET' && request.method !== 'POST') {
              return response.writeHead(405, { Allow: 'GET, POST' }).end()
            }
            const show = (code, state) => response.writeHead(code, {
              'Content-Type': 'text/html; charset=utf-8',
              'Cache-Control': 'no-store',
              'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
            }).end(render(template, state))
            const showDraft = (code, status) => {
              const rows = store.read()
              if (rows.length) validate({ id: batch.id, rows })
              return show(code, { stage: 'draft', rows, draftId: rows.length ? batch.id : '', status: status ?? (rows.length ? 'Đã lưu bản nháp ' + mode + '.' : 'Chưa có bản nháp ' + mode + '.') })
            }
            if (request.method === 'GET') {
              confirmation = ''
              return showDraft(200)
            }
            if (request.headers.origin !== origin || !request.headers['content-type']?.startsWith('application/x-www-form-urlencoded')) {
              return response.writeHead(403).end()
            }

            const chunks = []
            let length = 0
            for await (const chunk of request) {
              length += chunk.length
              if (length > 512) return response.writeHead(413).end()
              chunks.push(chunk)
            }
            const form = new URLSearchParams(Buffer.concat(chunks).toString('utf8'))
            if (form.get('action') === 'preview') {
              validate(batch)
              confirmation = randomBytes(16).toString('hex')
              return show(200, { stage: 'preview', rows: batch.rows, draftId: batch.id, confirmation, status: '30 từ vựng và 10 kanji. Chưa ghi bản nháp.' })
            }
            if (form.get('action') !== 'save') return response.writeHead(400).end()
            const confirmable = confirmation && form.get('confirmation') === confirmation && form.get('digest') === batch.id
            confirmation = ''
            if (!confirmable) return showDraft(409, 'Xác nhận không khớp. Hãy xem trước lại lô ' + mode + '.')
            try {
              store.save(batch)
            } catch {
              return showDraft(409, 'Chưa lưu được lô ' + mode + '. Bản nháp trước đó được giữ.')
            }
            return response.writeHead(303, { Location: route, 'Cache-Control': 'no-store' }).end()
          })().catch(() => {
            if (!response.headersSent) response.writeHead(500, { 'Cache-Control': 'no-store' })
            response.end()
          })
        })
      },
    }],
  })
})
