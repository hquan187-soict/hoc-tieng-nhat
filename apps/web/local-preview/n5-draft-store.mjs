import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

export const draftFixtureLabel = 'htn.p14-n5-draft-fixture'
export const draftFixtureDatabase = 'p14_n5_ui_fixture'
export const draftApprovedLabel = 'htn.p14-n5-draft-approved'
export const draftApprovedDatabase = 'p14_n5_ui_approved'

function digest(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

function itemDigest({ id, kind, text, reading, meaning, source }) {
  return digest([id, kind, text, reading, meaning, source.url, source.license, source.attribution,
    source.version, source.fileSha256])
}

export function makeDraftFixture() {
  const sourceUrl = new URL('../../../packages/content/fixtures/p06-exercises.json', import.meta.url)
  const file = readFileSync(sourceUrl)
  const fileSha256 = createHash('sha256').update(file).digest('hex')
  const sample = JSON.parse(file)
  const rows = ['vocabulary', 'kanji'].flatMap(kind => {
    const seed = sample.find(item => item.kind === kind)
    return Array.from({ length: kind === 'vocabulary' ? 30 : 10 }, (_, index) => {
      const letter = kind === 'vocabulary' ? 'V' : 'K'
      const id = 'N5-FIXTURE-' + letter + String(index + 1).padStart(2, '0') + '/r1'
      const source = { ...seed.source, version: 'fixture-r1', fileSha256 }
      const content = { id, kind, text: seed.text, reading: seed.readings[0], meaning: seed.senses[0].meaning, source }
      return { ...content, sha256: itemDigest(content) }
    })
  })
  const id = digest(rows.map(row => [row.id, row.sha256]))
  return { id, rows }
}

export function validateDraftFixture({ id, rows }) {
  assert.equal(rows.length, 40)
  assert.equal(new Set(rows.map(row => row.id)).size, 40)
  for (const [index, row] of rows.entries()) {
    const expected = 'N5-FIXTURE-' + (index < 30 ? 'V' : 'K') + String(index < 30 ? index + 1 : index - 29).padStart(2, '0') + '/r1'
    assert.equal(row.id, expected)
    assert.equal(row.kind, index < 30 ? 'vocabulary' : 'kanji')
    assert.ok([row.text, row.reading, row.meaning, row.source.attribution, row.source.version].every(value => typeof value === 'string' && value.trim()))
    assert.equal(row.source.license, 'FIXTURE')
    assert.match(row.source.url, /^https:\/\/fixtures\.example\.invalid\//)
    assert.match(row.source.fileSha256, /^[a-f0-9]{64}$/)
    assert.equal(itemDigest(row), row.sha256, row.id + ': digest mismatch')
  }
  assert.equal(id, digest(rows.map(row => [row.id, row.sha256])))
}

export function openDraftStore(container, { approved, validate }) {
  const labelName = approved ? draftApprovedLabel : draftFixtureLabel
  const database = approved ? draftApprovedDatabase : draftFixtureDatabase
  const itemPrefix = approved ? 'N5-CAND' : 'N5-FIXTURE'
  assert.match(container ?? '', /^[a-f0-9]{64}$/)
  const endpoint = process.env.DOCKER_HOST ?? execFileSync('docker', ['context', 'inspect', '--format', '{{(index .Endpoints "docker").Host}}'], { encoding: 'utf8', timeout: 5000 }).trim()
  assert.ok(endpoint.startsWith('unix://'), 'Expected a local Docker socket')
  const [label, isolation] = execFileSync('docker', ['inspect', '--format',
    '{{index .Config.Labels "' + labelName + '"}}\n{{json .HostConfig}}', container],
  { encoding: 'utf8', timeout: 5000 }).trim().split('\n')
  const host = JSON.parse(isolation)
  assert.equal(label, '1')
  assert.equal(host.NetworkMode, 'none')
  assert.equal(Object.keys(host.PortBindings ?? {}).length, 0)
  assert.equal((host.Binds ?? []).length, 0)
  assert.ok(host.Tmpfs?.['/var/lib/postgresql/data'])

  function sql(input) {
    return execFileSync('docker', ['exec', '-i', container, 'psql', '-XqAt', '-v', 'ON_ERROR_STOP=1',
      '-U', 'postgres', '-d', database], { input, encoding: 'utf8', timeout: 8000, stdio: ['pipe', 'pipe', 'pipe'] }).trim()
  }

  assert.equal(sql("SELECT current_database() || ':' || current_setting('listen_addresses');"), database + ':127.0.0.1')
  assert.equal(sql("SELECT count(*) FROM pg_namespace WHERE nspname = 'htn_private';"), '0')
  sql("CREATE TABLE IF NOT EXISTS draft_item (id text PRIMARY KEY CHECK (id ~ '^" + itemPrefix + "-[VK][0-9]{2}/r1$'), item jsonb NOT NULL);")

  function read() {
    return JSON.parse(sql("SELECT COALESCE(json_agg(item ORDER BY id), '[]') FROM draft_item;"))
      .sort((a, b) => b.kind.localeCompare(a.kind) || a.id.localeCompare(b.id))
  }

  function save(batch) {
    validate(batch)
    const batchJson = Buffer.from(JSON.stringify(batch.rows), 'utf8').toString('base64')
    sql([
      'BEGIN;',
      'LOCK TABLE draft_item IN SHARE ROW EXCLUSIVE MODE;',
      "DO $check$ BEGIN IF EXISTS (SELECT 1 FROM draft_item d LEFT JOIN jsonb_array_elements(convert_from(decode('" + batchJson + "','base64'),'UTF8')::jsonb) e ON d.id = e->>'id' WHERE d.item IS DISTINCT FROM e) THEN RAISE EXCEPTION 'DRAFT_FIXTURE_CONFLICT'; END IF; END $check$;",
      "INSERT INTO draft_item (id, item) SELECT e->>'id', e FROM jsonb_array_elements(convert_from(decode('" + batchJson + "','base64'),'UTF8')::jsonb) e ON CONFLICT (id) DO NOTHING;",
      'COMMIT;',
    ].join('\n'))
    return batch.id
  }

  return { read, save }
}
