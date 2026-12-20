import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { checkReview, ledgerPath } from './check_p14_n5_review.mjs'

const fakeLicense = { name: 'FIXTURE', evidence: 'Quyết định giả' }
const fakeRights = { public: true, offline: true, evidence: 'Phạm vi giả' }

function fixture(overrides = {}) {
  const tables = [
    ['Từ vựng · 30 mục', 'V', 30], ['Kanji · 10 mục', 'K', 10],
    ['Ngữ pháp · 10 mục', 'G', 10], ['Câu và đoạn nghe · 10 mục', 'L', 10],
  ].map(([heading, group, count]) => {
    const lines = [`## ${heading}`, '', '| Mã / revision | Ví dụ | Nghĩa | Rà |', '|---|---|---|---|']
    for (let index = 1; index <= count; index++) {
      const id = `N5-${group}${String(index).padStart(2, '0')}`
      lines.push(`| \`${id}/r1\` | Mẫu giả ${id} | Nghĩa giả | Đáp án giả |${group === 'L' ? ' Phần nghe giả |' : ''}`)
    }
    return lines.join('\n')
  })
  const ledger = {
    source: 'Nguồn giả', attribution: 'Ghi công giả', license: null, distribution: null,
    designatedReviewer: 'Reviewer fixture', reviews: [], ...overrides,
  }
  return [...tables, `## Sổ rà nội bộ\n\n\`\`\`json\n${JSON.stringify(ledger)}\n\`\`\``].join('\n\n')
}

function approval(id) {
  return { id, ...checkReview(fixture()).rows.get(id), status: 'approved', reviewer: 'Reviewer fixture', evidence: 'Phản hồi giả' }
}

test('the working ledger is readable and produces a repeatable summary', () => {
  const document = existsSync(ledgerPath) ? readFileSync(ledgerPath, 'utf8') : fixture()
  const result = checkReview(document)
  assert.equal(result.summary.items, 60)
  assert.deepEqual(checkReview(document), result)
})

test('requires 60 unique, correctly grouped IDs and complete rows', () => {
  const document = fixture()
  assert.throws(() => checkReview(document.replace('N5-V02/r1', 'N5-V01/r2')), /Duplicate ID/)
  assert.throws(() => checkReview(document.replace('N5-V02/r1', 'N5-K02/r1')), /ID outside its group/)
  assert.throws(() => checkReview(document.replace('N5-V02/r1', 'N5-V02/r0')), /Invalid ID\/revision/)
  assert.throws(() => checkReview(document.replace('Nghĩa giả', '')), /Incomplete row/)
})

test('requires source, attribution and evidence for any recorded rights', () => {
  assert.throws(() => checkReview(fixture({ source: '' })), /Source and attribution/)
  assert.throws(() => checkReview(fixture({ attribution: '' })), /Source and attribution/)
  assert.throws(() => checkReview(fixture({ license: { name: 'FIXTURE' } })), /Invalid license evidence/)
  assert.throws(() => checkReview(fixture({ distribution: { public: true, offline: true } })), /Invalid distribution evidence/)
})

test('binds each recorded review to the designated person and exact item content', () => {
  const review = approval('N5-V01')
  const document = fixture({ reviews: [review] })
  assert.equal(checkReview(document).summary.approved, 1)
  assert.throws(() => checkReview(document.replace('N5-V01/r1', 'N5-V01/r2')), /Review does not match/)
  assert.throws(() => checkReview(document.replace('Mẫu giả N5-V01', 'Nội dung đã đổi')), /Review does not match/)
  assert.throws(() => checkReview(fixture({ source: 'Nguồn khác', reviews: [review] })), /Review does not match/)
  assert.throws(() => checkReview(fixture({ reviews: [review, review] })), /Duplicate review/)
  assert.throws(() => checkReview(fixture({ reviews: [{ ...review, reviewer: 'Other fixture' }] })), /Wrong reviewer/)
})

test('excludes draft, requested changes, missing rights and listening transcripts', () => {
  const reviews = [approval('N5-V01'), approval('N5-L01'), { ...approval('N5-K01'), status: 'changes_requested' }]
  assert.equal(checkReview(fixture({ reviews, distribution: fakeRights })).summary.eligibleForExportReview, 0)
  assert.equal(checkReview(fixture({ reviews, license: fakeLicense })).summary.eligibleForExportReview, 0)
  assert.equal(checkReview(fixture({ reviews, license: fakeLicense, distribution: { ...fakeRights, offline: false } })).summary.eligibleForExportReview, 0)
  assert.equal(checkReview(fixture({ reviews, license: fakeLicense, distribution: { ...fakeRights, public: false } })).summary.eligibleForExportReview, 0)
  assert.deepEqual(checkReview(fixture({ reviews, license: fakeLicense, distribution: fakeRights })).summary, {
    items: 60, pending: 57, approved: 2, changesRequested: 1, eligibleForExportReview: 1,
  })
})
