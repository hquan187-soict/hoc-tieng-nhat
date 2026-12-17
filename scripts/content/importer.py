"""Import a local selection. Never fetch sources or overwrite existing batches."""
import argparse
import csv
import hashlib
import json
import random
from collections import defaultdict
from pathlib import Path
from xml.etree import ElementTree as ET

from adapters import examples, labels
from catalog import LEVELS, check, evidence_digest, identity, key, label_key, source_ok, string


def dictionary(path, wanted, kana, matches, senses):
    for _, entry in ET.iterparse(path):
        if entry.tag == 'entry':
            uid = entry.findtext('ent_seq')
            for r in entry.findall('r_ele'):
                reading = r.findtext('reb')
                if uid not in wanted and reading not in kana:
                    continue
                restricted = r.findall('re_restr')
                spellings = [e.text for e in entry.findall('k_ele/keb')]
                forms = [] if r.find('re_nokanji') is not None else spellings
                if restricted:
                    forms = [w for w in forms if w in [e.text for e in restricted]]
                elif not forms:
                    forms = [reading]
                elif reading in kana:
                    # Only a raw-row request may use reb in place of a kanji spelling.
                    matches[reading].add(uid)
                    if uid in kana[reading]:
                        forms.append(reading)
                for word in set(forms):
                    if reading in kana and word == reading:
                        matches[word].add(uid)
                    if uid not in wanted:
                        continue
                    for n, sense in enumerate(entry.findall('sense'), 1):
                        if (all(not sense.findall(tag) or value in [e.text for e in sense.findall(tag)]
                                for tag, value in [('stagk', word), ('stagr', reading)])
                                and sense.find('gloss') is not None):
                            senses.add((uid, word, reading, str(n)))
                    yield uid, word, reading
        elif entry.tag == 'character':
            uid = entry.findtext('literal')
            if uid in wanted:
                for r in entry.findall('reading_meaning/rmgroup/reading'):
                    if r.get('r_type') in ('ja_on', 'ja_kun'):
                        yield uid, uid, r.text.strip('-').split('.')[0]
        else:
            continue
        entry.clear()


def generate(rows, sentences):
    pools = defaultdict(list)
    for row in rows:
        pools[row['level'], row['kind']].append(row)
    for row in rows:
        text, reading, vi = row['text'], row['reading'], row['meaningVi']
        label = 'Kanji' if row['kind'] == 'kanji' else 'Từ'
        specs = [('kana', f'{label} {text} ({vi}) đọc thế nào?', 'reading'),
                 ('meaning', f'{label} {text} ({reading}) nghĩa là gì?', 'meaningVi'),
                 ('writing', f'{label} nào đọc là {reading} ({vi})?', 'text')]
        if key(text) == key(reading):
            # Both reading and writing prompts would print the answer.
            specs = [('meaning', f'{label} {text} nghĩa là gì?', 'meaningVi')]
        if row['id'] in sentences:
            sentence, source = sentences[row['id']]
            if sentence.count(text) != 1:
                raise ValueError(f'cloze: {sentence}')
            specs.append(('cloze', sentence.replace(text, '＿＿') + f' ({vi})', 'text'))
        rng = random.Random(row['id'])
        for kind, prompt, field in specs:
            answer = row[field]
            excluded = set(map(key, row['readings'] if kind == 'kana' else [answer]))
            options = [answer]
            pool = pools[row['level'], row['kind']]
            for other in rng.sample(pool, len(pool)):
                option = other[field]
                if key(other['text']) == key(text) or key(option) in excluded:
                    continue
                excluded.add(key(option))
                options.append(option)
                if len(options) == 4:
                    break
            if len(options) < 2:
                continue
            rng.shuffle(options)
            q = dict(kind=kind, prompt=prompt, answer=answer, choices=options)
            if kind == 'cloze':
                q['source'] = source
            row['questions'].append(q)
        if issue := check(row):
            raise ValueError(f"{row['id']}: {issue}")


def ledger(folder, digest):
    data = (folder / 'internal.json').read_bytes()
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError('HOLD: internal ledger checksum')
    doc = json.loads(data)
    records = {}
    if not string(doc.get('version')):
        raise ValueError('HOLD: internal ledger version')
    for rec in doc['items']:
        if (not string(rec.get('id')) or rec['id'] in records or rec.get('pool') != 'shortlist'
                or any(not string(rec.get(k)) or key(rec[k]) in ('hold', 'pending', 'unknown')
                       for k in ('reason', 'topic'))):
            raise ValueError('HOLD: duplicate or unselected internal item')
        records[rec['id']] = rec
    return doc['version'], records


def build(folder, internal_sha256=None):
    sources = json.loads((folder / 'sources.json').read_text())

    def provenance(name, uid):
        meta = sources.get(name)
        if not isinstance(meta, dict):
            raise ValueError(f'HOLD: {name}')
        source = dict(meta, id=uid)
        if (meta.get('status') not in ('FIXTURE', 'VERIFIED') or not source_ok(source)
                or (meta['status'] == 'VERIFIED' and
                    not all(string(meta.get(k)) for k in ('publisher', 'licenseUrl')))):
            raise ValueError(f'HOLD: {name}')
        return source

    with (folder / 'jlpt.tsv').open() as f:
        selected = list(csv.DictReader(f, delimiter='\t'))
    community, internal, kana = [], [], defaultdict(set)
    for item in selected:
        if item['kind'] not in ('vocabulary', 'kanji') or item['level'] not in LEVELS:
            raise ValueError('HOLD: invalid level or kind')
        route = item.get('classification', 'community')
        if route == 'internal' and not item.get('rawRow'):
            internal.append(item)
        elif route == 'community':
            community.append(item)
            if item.get('rawRow'):
                kana[item['text']].add(item['sourceId'])
        else:
            raise ValueError('HOLD: classification')
    if internal:
        version, records = ledger(folder, internal_sha256)
    try:
        levels = labels(folder, community, provenance('jlpt', 'selection')) if community else {}
    except (FileNotFoundError, json.JSONDecodeError) as exc:
        raise ValueError(f'HOLD: OpenJLPT {exc}') from exc
    wanted = defaultdict(set)
    for item in selected:
        wanted[item['kind']].add(item['sourceId'])
    readings = defaultdict(list)
    matches, senses = defaultdict(set), set()
    extra_kinds = {r['kind'] for r in selected if r.get('classification') == 'internal' or r.get('rawRow')}
    names = {'vocabulary': 'jmdict', 'kanji': 'kanjidic2'}
    for kind, ids in wanted.items():
        name = names[kind]
        meta = provenance(name, 'dictionary')
        path = folder / (name + '.xml')
        if kind in extra_kinds:
            digest = hashlib.sha256()
            with path.open('rb') as stream:
                for block in iter(lambda: stream.read(1024 * 1024), b''):
                    digest.update(block)
                if digest.hexdigest() != meta.get('sha256'):
                    raise ValueError(f'HOLD: checksum {name}.xml')
        for uid, text, reading in dictionary(path, ids, kana, matches, senses):
            readings[kind, uid, text].append(reading)

    sentence_ids = {s['sentenceId'] for s in selected if s.get('sentenceId')}
    try:
        matched = examples(folder, sentence_ids, provenance('tatoeba', 'sentences')) if sentence_ids else {}
    except FileNotFoundError as exc:
        raise ValueError(f'HOLD: Tatoeba {exc}') from exc

    entries, sentences, sequences = {}, {}, {}
    duplicates = 0
    for item in selected:
        kind, uid, text = item['kind'], item['sourceId'], item['text']
        row = {k: item[k] for k in ('id', 'level', 'kind', 'text', 'reading', 'meaningVi')}
        row.update(source=provenance(names[kind], uid), readings=readings[kind, uid, text], questions=[])
        number = item.get('rawRow')
        project = item.get('classification') == 'internal'
        if project:
            record = records.get(row['id'])
            fields = ('level', 'kind', 'sourceId', 'text', 'reading', 'meaningVi', 'sense')
            if not record or any(record.get(k) != item.get(k) for k in fields):
                raise ValueError(f"HOLD: internal ledger mismatch {row['id']}")
            label = dict(classification='internal', id=row['id'], version=version,
                         sha256=internal_sha256, topic=record.get('topic'), reason=record.get('reason'))
        elif number:
            raw = levels.get((row['level'], kind, int(number)))
            if not raw or matches[text] != {uid} or text != row['reading']:
                raise ValueError(f'HOLD: missing or ambiguous raw reading {text}')
            label = dict(raw, readingSource='jmdict')
        else:
            label = levels.get((row['level'], kind, label_key(kind, text, row['reading'])))
            if not label:
                raise ValueError(f"HOLD: no matching OpenJLPT label for {row['id']}")
        row['levelSource'] = label
        if project or number:
            label['dictionary'] = names[kind]
            if kind == 'vocabulary':
                if (uid, text, row['reading'], item.get('sense')) not in senses:
                    raise ValueError(f'HOLD: sense {text}')
                label['sense'] = int(item['sense'])
            elif text == uid and len(text) == 1:
                label['ucs'] = f'U+{ord(text):04X}'
            label['evidenceSha256'] = evidence_digest(row)
        if kind == 'vocabulary':
            if uid in sequences and (project or number or sequences[uid]):
                raise ValueError(f'HOLD: duplicate ent_seq {uid}')
            sequences[uid] = bool(project or number)
        if issue := check(row):
            raise ValueError(f"{item['id']}: {issue}")
        index = identity(row)
        if index in entries:
            if (project or number or 'evidenceSha256' in entries[index]['levelSource']
                    or entries[index]['meaningVi'] != row['meaningVi'] or entries[index]['level'] != row['level']):
                raise ValueError(f'conflict: {index}')
            duplicates += 1
            continue
        entries[index] = row
        if sid := item.get('sentenceId'):
            sentences[row['id']] = matched[sid]
    rows = list(entries.values())
    if not rows or len({key(r['id']) for r in rows}) != len(rows):
        raise ValueError('empty selection or duplicate ids')
    generate(rows, sentences)
    return rows, duplicates


def write(rows, root):
    groups = defaultdict(list)
    for r in rows:
        groups[root / r['level'].lower() / r['kind'] / 'import.json'].append(r)
    if any(p.exists() for p in groups):
        raise FileExistsError('Use a fresh output directory')
    for path, batch in groups.items():
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open('x') as f:
            json.dump(batch, f, ensure_ascii=False, indent=2)
            f.write('\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('input', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--internal-sha256')
    args = parser.parse_args()
    rows, duplicates = build(args.input, args.internal_sha256)
    write(rows, args.output)
    print(f'items={len(rows)} duplicates={duplicates} questions={sum(len(r["questions"]) for r in rows)}')
