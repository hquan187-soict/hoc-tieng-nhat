import { readFile } from 'node:fs/promises'
import { PACK_BYTES, validateImport } from './index.ts'

async function main() {
  const [action, value, extra] = process.argv.slice(2)
  const usage = 'Content CLI: validate|dry-run|import <file>, inspect, approve|publish <draftId>, rollback <generation>'
  if (extra || !action || !['validate', 'dry-run', 'import', 'inspect', 'approve', 'publish', 'rollback'].includes(action)) {
    throw new Error(usage)
  }
  let body: object = { action }
  if (['validate', 'dry-run', 'import'].includes(action)) {
    if (!value) throw new Error(usage)
    const file = await readFile(value)
    if (file.length > PACK_BYTES) throw new Error('INPUT_TOO_LARGE')
    const { entries, issues, privateSkipped } = validateImport(JSON.parse(file.toString('utf8')))
    process.stdout.write(JSON.stringify({ valid: entries.length, privateSkipped, issues }) + '\n')
    if (issues.length) { process.exitCode = 1; return }
    if (action === 'validate') return
    body = { action: action === 'dry-run' ? 'preview' : action, entries }
  } else if (action === 'approve' || action === 'publish') {
    if (!value || !/^[a-f0-9]{64}$/.test(value)) throw new Error(usage)
    body = { action, draftId: value }
  } else if (action === 'rollback') {
    if (!value || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw new Error(usage)
    body = { action, generation: Number(value) }
  } else if (value) {
    throw new Error(usage)
  }

  const bearer = process.env.HTN_CONTENT_BEARER
  if (!bearer) throw new Error('HTN_CONTENT_BEARER_REQUIRED')
  const response = await fetch('http://127.0.0.1:8787/api/v1/admin/content', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + bearer, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(12_000),
  })
  process.stdout.write(await response.text() + '\n')
  if (!response.ok) process.exitCode = 1
}

main().catch((error: unknown) => {
  process.stderr.write((error instanceof Error ? error.message : 'CONTENT_CLI_ERROR') + '\n')
  process.exitCode = 1
})
