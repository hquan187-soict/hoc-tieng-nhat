import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

export const ledgerPath = new URL('../docs/archive/2026-12-16-p14-micro/P14-N5-drafts.md', import.meta.url)

const sections = [
  ['Từ vựng · 30 mục', 'V', 30, 4],
  ['Kanji · 10 mục', 'K', 10, 4],
  ['Ngữ pháp · 10 mục', 'G', 10, 4],
  ['Câu và đoạn nghe · 10 mục', 'L', 10, 5],
]

const hasText = (value) => typeof value === 'string' && value.trim().length > 0

export function checkReview(markdown) {
  const parts = markdown.replaceAll('\r\n', '\n').split(/^## /m)
  const ledger = parts.filter((part) => part.startsWith('Sổ rà nội bộ\n'))
  assert.equal(ledger.length, 1, 'Expected one internal review ledger')
  const block = ledger[0].match(/^```json\n([\s\S]+?)\n```$/m)
  assert.ok(block, 'Missing internal review JSON')
  const { source, attribution, license, distribution, designatedReviewer, reviews } = JSON.parse(block[1])
  assert.ok(hasText(source) && hasText(attribution), 'Source and attribution are required')
  assert.ok(license === null || (hasText(license?.name) && hasText(license?.evidence)), 'Invalid license evidence')
  assert.ok(distribution === null || (
    typeof distribution?.public === 'boolean' && typeof distribution?.offline === 'boolean' && hasText(distribution.evidence)
  ), 'Invalid distribution evidence')
  assert.ok(Array.isArray(reviews), 'Review results must be a list')
  assert.ok(hasText(designatedReviewer), 'A designated reviewer is required')

  // shortcut: this internal ledger uses four fixed Markdown tables and shared provenance; revisit for mixed sources.
  const rows = new Map()
  for (const [heading, group, expectedCount, expectedFields] of sections) {
    const matches = parts.filter((part) => part.startsWith(`${heading}\n`))
    assert.equal(matches.length, 1, `Expected one ${heading} section`)
    const lines = matches[0].split('\n').filter((line) => line.startsWith('|'))
    const [header, separator, ...items] = lines
    assert.ok(header?.startsWith('| Mã / revision |') && separator?.startsWith('|---|'), `Invalid table for ${heading}`)
    assert.equal(items.length, expectedCount, `Wrong number of rows in ${heading}`)
    for (const line of items) {
      const fields = line.split('|').slice(1, -1).map((value) => value.trim())
      assert.ok(line.endsWith('|') && fields.length === expectedFields && fields.every(hasText), `Incomplete row in ${heading}`)
      const match = /^`(N5-([VKGL])(\d{2}))\/(r[1-9]\d*)`$/.exec(fields[0])
      assert.ok(match, `Invalid ID/revision: ${fields[0]}`)
      const [, id, idGroup, number, revision] = match
      assert.ok(idGroup === group && Number(number) >= 1 && Number(number) <= expectedCount, `ID outside its group: ${id}`)
      assert.ok(!rows.has(id), `Duplicate ID: ${id}`)
      const sha256 = createHash('sha256').update(JSON.stringify([source, attribution, ...fields])).digest('hex')
      rows.set(id, { revision, sha256 })
    }
  }

  const summary = { items: rows.size, pending: rows.size, approved: 0, changesRequested: 0, eligibleForExportReview: 0 }
  const rightsRecorded = license !== null && distribution?.public === true && distribution.offline === true
  const reviewedIds = new Set()
  for (const { id, revision, sha256, status, reviewer, evidence } of reviews) {
    const item = rows.get(id)
    assert.ok(item && item.revision === revision && item.sha256 === sha256, `Review does not match current content: ${id}/${revision}`)
    assert.ok(!reviewedIds.has(id), `Duplicate review: ${id}`)
    assert.ok(reviewer === designatedReviewer && hasText(evidence), `Wrong reviewer or missing review evidence: ${id}`)
    assert.ok(status === 'approved' || status === 'changes_requested', `Invalid review status: ${id}`)
    reviewedIds.add(id)
    summary.pending--
    if (status === 'changes_requested') {
      summary.changesRequested++
      continue
    }
    summary.approved++
    // The listening rows in this ledger are transcript drafts without reviewed recordings.
    if (rightsRecorded && !id.startsWith('N5-L')) summary.eligibleForExportReview++
  }
  return { summary, rows }
}

if (import.meta.main) {
  const { summary, rows } = checkReview(readFileSync(ledgerPath, 'utf8'))
  console.log(JSON.stringify(summary))
  if (process.argv.includes('--fingerprints')) {
    for (const [id, { revision, sha256 }] of rows) console.log(`${id}/${revision} ${sha256}`)
  }
}
