import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

const root = new URL('../../../', import.meta.url)
const path = 'docs/packages/P14-N5-EDRDG-internal-candidate.md'
const approvedCommit = '54771e3'
const contentCommit = '6ed6852'

function digest(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

function fields(line) {
  return line.split('|').slice(1, -1).map(cell => cell.trim())
}

function decode(document, status) {
  const section = document.split(/^## Nguồn, thay đổi và quyền$/m)[1].split(/^## /m)[0]
  const shared = Array.from(section.matchAll(/^- (.+)$/gm), ([, line]) => line)
  const sources = new Map(section.split('\n').filter(line => /^\| [JK] \|/.test(line)).map(line => {
    const source = fields(line)
    return [source[0], source]
  }))
  const rows = document.split('\n').filter(line => line.startsWith('| N5-CAND-')).map(fields)
  const marks = Array.from(document.matchAll(/^(N5-CAND-[VK]\d{2}\/r1) (approved|pending) ([0-9a-f]{64})$/gm))
  assert.equal(rows.length, 40)
  assert.equal(marks.length, 40)
  assert.equal(shared.length, 4)
  assert.equal(sources.size, 2)

  return rows.map((row, index) => {
    const expected = 'N5-CAND-' + (index < 30 ? 'V' : 'K') + String(index < 30 ? index + 1 : index - 29).padStart(2, '0') + '/r1'
    const [id, , text, reading, meaning, key] = row
    const source = sources.get(key[0])
    assert.ok(row.length === 6 && row.every(Boolean) && source?.length === 5 && source.every(Boolean), id)
    assert.equal(id, expected)
    const sha256 = digest([shared, source, row])
    assert.deepEqual(marks[index].slice(1), [id, status, sha256], id + ': approval or digest mismatch')
    return {
      id, kind: index < 30 ? 'vocabulary' : 'kanji', text, reading, meaning, key,
      source: { name: source[1], url: source[2], version: source[3], fileSha256: source[4],
        license: 'CC BY-SA 4.0', attribution: shared[0] },
      approvedFields: { shared, source, row }, sha256,
    }
  })
}

export function makeApprovedDraft() {
  const snapshot = (commit) => execFileSync('git', ['show', commit + ':' + path], { cwd: root, encoding: 'utf8' })
  const rows = decode(snapshot(approvedCommit), 'approved')
  assert.deepEqual(rows, decode(snapshot(contentCommit), 'pending'))
  assert.deepEqual(rows, decode(readFileSync(new URL(path, root), 'utf8'), 'approved'))
  const id = digest(rows.map(row => [row.id, row.sha256]))
  return { id, rows }
}

export function validateApprovedDraft(batch, expected) {
  assert.equal(batch.id, expected.id)
  assert.equal(batch.rows.length, 40)
  for (const [index, item] of batch.rows.entries()) {
    const { shared, source, row } = item.approvedFields
    assert.equal(item.sha256, digest([shared, source, row]), item.id + ': digest mismatch')
    assert.deepEqual(item, expected.rows[index], item.id + ': differs from approved row')
  }
}
