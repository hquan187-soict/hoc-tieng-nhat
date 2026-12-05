import { readFile } from 'node:fs/promises'
import { isFSRSWeights, isObject, isRetention, isUuid, readPullPage, readSnapshot } from '@htn/contracts'
import type { JournalEntry, JournalPosition } from '@htn/contracts'
import { trainingSequences } from './index.ts'

async function main() {
  const [command, file, confirmation] = process.argv.slice(2)
  if (command === 'export') {
    const bearer = process.env.HTN_FSRS_BEARER
    if (!bearer) throw new Error('HTN_FSRS_BEARER_REQUIRED')
    let cursor: JournalPosition = null
    const changes: JournalEntry[] = []
    for (;;) {
      const url = new URL('http://127.0.0.1:8787/api/v1/sync/pull?retained=true')
      if (cursor) url.searchParams.set('cursor', cursor)
      const response = await fetch(url, {
        redirect: 'error', signal: AbortSignal.timeout(12_000), headers: { Authorization: 'Bearer ' + bearer },
      })
      if (!response.ok) throw new Error(`EXPORT_FAILED_${response.status}`)
      const page = readPullPage(await response.json())
      if (page.fromCursor !== cursor) throw new Error('INVALID_EXPORT_CURSOR')
      changes.push(...page.changes)
      cursor = page.nextCursor
      if (!page.hasMore) break
    }
    process.stdout.write(JSON.stringify(readSnapshot({ schemaVersion: 1, cursor, changes })) + '\n')
    return
  }
  if (!file || (command !== 'inspect' && command !== 'preview' && command !== 'apply')) {
    throw new Error('optimizer export | inspect <snapshot.json> | preview <snapshot.json> --confirm-training | apply <preview.json> --confirm-apply')
  }
  if (command === 'apply') {
    if (confirmation !== '--confirm-apply') throw new Error('APPLICATION_CONFIRMATION_REQUIRED')
    const preview: unknown = JSON.parse(await readFile(file, 'utf8'))
    if (!isObject(preview) || preview.modelVersion !== 'FSRS-6' || !isUuid(preview.configId) ||
        !isUuid(preview.baseCursor) || !isRetention(preview.retention) || !isFSRSWeights(preview.weights)) {
      throw new Error('INVALID_PREVIEW')
    }
    const bearer = process.env.HTN_FSRS_BEARER
    if (!bearer) throw new Error('HTN_FSRS_BEARER_REQUIRED')
    const response = await fetch('http://127.0.0.1:8787/api/v1/sync/memory/config', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12_000),
      headers: { Authorization: 'Bearer ' + bearer, 'Content-Type': 'application/json' },
      body: JSON.stringify({ configId: preview.configId, retention: preview.retention, weights: preview.weights,
        baseCursor: preview.baseCursor, confirmed: true }),
    })
    process.stdout.write(await response.text() + '\n')
    if (!response.ok) process.exitCode = 1
    return
  }
  const snapshot = readSnapshot(JSON.parse(await readFile(file, 'utf8')))
  const sequences = trainingSequences(snapshot.changes)
  const count = sequences.reduce((sum, sequence) => sum + sequence.length - 1, 0)
  const summary = { modelVersion: 'FSRS-6', units: sequences.length, eligibleObservations: count }
  if (command === 'inspect') {
    process.stdout.write(JSON.stringify(summary) + '\n')
    return
  }
  if (confirmation !== '--confirm-training') throw new Error('TRAINING_CONFIRMATION_REQUIRED')
  // The product pilot only previews training once 400 eligible observations are present.
  if (count < 400 || !isUuid(snapshot.cursor)) throw new Error('INSUFFICIENT_HISTORY')
  const { computeParameters, FSRSBindingReview, FSRSBindingItem } = await import('@open-spaced-repetition/binding')
  const items = sequences.flatMap((sequence) => {
    const reviews = sequence.map(({ rating, days }) => new FSRSBindingReview(rating, days))
    return reviews.slice(1).map((_, index) => new FSRSBindingItem(reviews.slice(0, index + 2)))
  })
  const weights = await computeParameters(items, {
    modelVersion: 'FSRS-6', enableShortTerm: true, numRelearningSteps: 1,
  })
  if (!isFSRSWeights(weights)) throw new Error('INVALID_TRAINED_WEIGHTS')
  const latest = [...snapshot.changes].reverse().find(({ change }) => change.type === 'scheduler.configured')?.change
  const retention = latest?.type === 'scheduler.configured' ? latest.retention : 0.9
  process.stdout.write(JSON.stringify({ ...summary, weights, retention, baseCursor: snapshot.cursor,
    configId: crypto.randomUUID(), previewOnly: true }) + '\n')
}

main().catch((error: unknown) => {
  process.stderr.write((error instanceof Error ? error.message : 'OPTIMIZER_FAILED') + '\n')
  process.exitCode = 1
})
