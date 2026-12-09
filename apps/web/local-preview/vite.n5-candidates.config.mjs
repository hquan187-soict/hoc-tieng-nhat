import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig, mergeConfig } from 'vite'
import appConfig from '../vite.config.ts'

const route = '/preview/n5-candidates'
const repo = new URL('../../../', import.meta.url)
const reviewPath = 'docs/packages/P14-N5-EDRDG-internal-candidate.md'

function tableCells(line) {
  return line.split('|').slice(1, -1).map(cell => cell.trim())
}

function approvedContent() {
  const review = readFileSync(new URL(reviewPath, repo), 'utf8')
  const original = execFileSync('git', ['show', '54771e3:' + reviewPath], { cwd: repo, encoding: 'utf8' })
  const markPattern = /^(N5-CAND-[VK]\d{2}\/r1) approved ([0-9a-f]{64})$/gm
  const marks = new Map(Array.from(review.matchAll(markPattern), ([, id, digest]) => [id, digest]))
  assert.equal(Array.from(review.matchAll(markPattern)).length, 40, 'Expected exactly 40 approval records')
  assert.deepEqual([...marks], Array.from(original.matchAll(markPattern), ([, id, digest]) => [id, digest]), 'Approval records differ from 54771e3')

  const sourceSection = review.split(/^## Nguồn, thay đổi và quyền$/m)[1].split(/^## /m)[0]
  const shared = Array.from(sourceSection.matchAll(/^- (.+)$/gm), ([, line]) => line)
  const sources = new Map(sourceSection.split('\n').filter(line => /^\| [JK] \|/.test(line)).map(line => {
    const cells = tableCells(line)
    return [cells[0], cells]
  }))
  const rows = review.split('\n').filter(line => line.startsWith('| N5-CAND-')).map(tableCells)
  const expected = ['V', 'K'].flatMap(group => Array.from({ length: group === 'V' ? 30 : 10 },
    (_, index) => 'N5-CAND-' + group + String(index + 1).padStart(2, '0') + '/r1'))
  assert.deepEqual(rows.map(row => row[0]), expected, 'Unexpected candidate IDs or revision')
  for (const row of rows) {
    const id = row[0]
    assert.ok(row.length === 6 && row.every(Boolean), id + ': incomplete row')
    const source = sources.get(row[5][0])
    const digest = createHash('sha256').update(JSON.stringify([shared, source, row])).digest('hex')
    assert.equal(digest, marks.get(id), id + ': digest differs from approval')
  }
  return { rows, sources, shared }
}

function escapeHtml(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

function render() {
  const { rows, sources, shared } = approvedContent()
  const template = readFileSync(new URL('./n5-candidates.html', import.meta.url), 'utf8')
  const items = rows.map(row => {
    const [id, , head, reading, meaning, key] = row.map(escapeHtml)
    return [
      '<li data-candidate="' + id + '">',
      '<div class="word"><strong lang="ja">' + head + '</strong><span class="reading" lang="ja">' + reading + '</span></div>',
      '<p class="meaning">' + meaning + '</p>',
      '<div class="meta"><a class="key" href="#source-' + key[0] + '">' + key + '</a><span>' + id + '</span></div>',
      '</li>',
    ].join('')
  })
  const credits = [...sources.values()].map(source => {
    const [code, name, url, version, digest] = source.map(escapeHtml)
    return '<li id="source-' + code + '"><a href="' + url + '" target="_blank" rel="noopener noreferrer">' +
      name + ' · ' + code + '</a><span>' + url.split('/').at(-1) + ' · ' + version +
      '</span><small>SHA-256 <code>' + digest + '</code></small></li>'
  })
  return template.replace('%%WORDS%%', () => items.slice(0, 30).join('\n'))
    .replace('%%KANJI%%', () => items.slice(30).join('\n'))
    .replace('%%CREDITS%%', () => credits.join('\n'))
    .replace('%%COPYRIGHT%%', () => escapeHtml(shared[0]))
    .replace('%%CHANGES%%', () => escapeHtml(shared[3]))
}

export default defineConfig(({ command, isPreview }) => {
  if (command !== 'serve' || isPreview) {
    throw new Error('N5-CAND is available only on the local Vite development server.')
  }
  return mergeConfig(appConfig, {
    envDir: false,
    cacheDir: fileURLToPath(new URL('build/p14/n5-candidates-vite', repo)),
    server: { host: '127.0.0.1', port: 51953, strictPort: true, hmr: false },
    plugins: [{
      name: 'htn-p14-n5-candidates-preview',
      configResolved(config) {
        assert.equal(config.server.host, '127.0.0.1', 'N5-CAND must bind to 127.0.0.1')
      },
      configureServer(server) {
        const html = render()
        server.middlewares.use((request, response, next) => {
          if (request.url?.split('?', 1)[0] !== route) return next()
          if (request.method !== 'GET' && request.method !== 'HEAD') {
            response.writeHead(405, { Allow: 'GET, HEAD' }).end()
            return
          }
          response.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store',
            'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
          }).end(request.method === 'HEAD' ? undefined : html)
        })
      },
    }],
  })
})
