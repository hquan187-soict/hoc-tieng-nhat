import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const stage = process.argv[2];
const read = name => JSON.parse(readFileSync(join(stage, name), 'utf8'));
const v1 = read('v1.json');
const v2 = read('v2.json');
const pending = read('outbox.json');
assert.deepEqual([v1.version, v2.version], [1, 2]);
assert.deepEqual(pending, [
  { eventId: 'pending-1', contentVersion: 1, memoryUnitId: 'unit-vocab' },
  { eventId: 'pending-2', contentVersion: 2, memoryUnitId: 'unit-split-a' },
]);

const resolve = (packs, event) => packs.find(pack => pack.version === event.contentVersion)
  ?.entries.find(entry => entry.unitId === event.memoryUnitId);
const traceEntry = entry => entry ? [
  entry.itemId, entry.senseId, entry.unitId, entry.revisionId, entry.wording,
  entry.status, entry.sources.map(source => [
    source.field, source.sourceId, source.upstreamKey, source.license, source.attribution,
  ].join(':')).join(','),
].join('|') : 'missing';
const study = pack => pack.entries.filter(entry => entry.status === 'active');
const vocab = pack => pack.entries.find(entry => entry.unitId === 'unit-vocab');
assert.equal(vocab(v1).senseId, vocab(v2).senseId);
assert.equal(vocab(v1).itemId, vocab(v2).itemId);
assert.equal(vocab(v1).revisionId, 'revision-vocab-v1');
assert.equal(vocab(v2).revisionId, 'revision-vocab-v2');
assert.deepEqual(vocab(v1).sources, [{
  field: 'wording', sourceId: 'fixture-source', upstreamKey: 'test-upstream',
  license: 'FIXTURE', attribution: 'Synthetic example',
}]);
assert.deepEqual(vocab(v2).sources, [{
  field: 'wording', sourceId: 'fixture-source-v2', upstreamKey: 'test-upstream-v2',
  license: 'FIXTURE', attribution: 'Synthetic revision',
}]);
const sameLabel = study(v1).filter(entry => entry.wording === 'Same label');
assert.deepEqual(sameLabel.map(entry => entry.senseId), ['sense-merge-a', 'sense-merge-b']);
assert.deepEqual(study(v2).map(entry => entry.unitId), [
  'unit-kanji', 'unit-merge', 'unit-split-a', 'unit-split-b', 'unit-vocab', 'unit-vocab-production',
]);
assert.equal(resolve([v1], pending[1]), undefined);
assert.equal(resolve([v1], { contentVersion: 1, memoryUnitId: 'unit-vocab-production' }), undefined);
assert.equal(resolve([v1, v2], pending[1]).revisionId, 'revision-split-a');
assert.equal(resolve([v1, v2], pending[0]).revisionId, 'revision-vocab-v1');
assert.equal(resolve([v1], { contentVersion: 1, memoryUnitId: 'unit-grammar' }).revisionId,
  'revision-grammar-v1');
const transitions = v2.transitions.map(link =>
  [link.kind, link.fromVersion, link.fromSenseId, link.toSenseId].join('|'));
assert.deepEqual(transitions, [
  'merge|1|sense-merge-a|sense-merge', 'merge|1|sense-merge-b|sense-merge',
  'split|1|sense-grammar|sense-split-a', 'split|1|sense-grammar|sense-split-b',
]);

for (const pack of [v1, v2]) {
  console.log(`pack|${pack.version}`);
  pack.entries.forEach(entry => console.log(traceEntry(entry)));
}
transitions.forEach(line => console.log(line));
for (const event of pending) {
  for (const packs of [[v1], [v1, v2]]) {
    console.log(`${event.eventId}|${traceEntry(resolve(packs, event))}`);
  }
}
