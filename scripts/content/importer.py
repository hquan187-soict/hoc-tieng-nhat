"""Import a local selection. Never fetch sources or overwrite existing batches."""
import csv
import json
import random
import sys
from collections import defaultdict
from pathlib import Path
from xml.etree import ElementTree as ET

from adapters import examples, labels
from catalog import check, identity, key, label_key, source_ok, string


def dictionary(path, wanted):
    for _, entry in ET.iterparse(path):
        if entry.tag == 'entry':
            uid = entry.findtext('ent_seq')
            if uid in wanted:
                spellings = entry.findall('k_ele/keb')
                for r in entry.findall('r_ele'):
                    kana = r.findtext('reb')
                    restricted = [e.text for e in r.findall('re_restr')]
                    if not spellings or r.find('re_nokanji') is not None:
                        yield uid, kana, kana
                    else:
                        for word in spellings:
                            if not restricted or word.text in restricted:
                                yield uid, word.text, kana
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
    for row in rows:
        text, reading, vi = row['text'], row['reading'], row['meaningVi']
        label = 'Kanji' if row['kind'] == 'kanji' else 'Từ'
        specs = [('kana', f'{label} {text} ({vi}) đọc thế nào?', 'reading'),
                 ('meaning', f'{label} {text} ({reading}) nghĩa là gì?', 'meaningVi'),
                 ('writing', f'{label} nào đọc là {reading} ({vi})?', 'text')]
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
            for other in rows:
                option = other[field]
                if (other['kind'] != row['kind'] or other['level'] != row['level']
                        or other['text'] == text or key(option) in excluded):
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


def build(folder):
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

    label_meta = provenance('jlpt', 'selection')
    with (folder / 'jlpt.tsv').open() as f:
        selected = list(csv.DictReader(f, delimiter='\t'))
    try:
        levels = labels(folder, selected, label_meta)
    except (FileNotFoundError, json.JSONDecodeError) as exc:
        raise ValueError(f'HOLD: OpenJLPT {exc}') from exc
    wanted = defaultdict(set)
    for item in selected:
        wanted[item['kind']].add(item['sourceId'])
    readings = defaultdict(list)
    names = {'vocabulary': 'jmdict', 'kanji': 'kanjidic2'}
    for kind, ids in wanted.items():
        name = names[kind]
        provenance(name, 'dictionary')
        for uid, text, reading in dictionary(folder / (name + '.xml'), ids):
            readings[kind, uid, text].append(reading)

    sentence_ids = {s['sentenceId'] for s in selected if s.get('sentenceId')}
    try:
        matched = examples(folder, sentence_ids, provenance('tatoeba', 'sentences')) if sentence_ids else {}
    except FileNotFoundError as exc:
        raise ValueError(f'HOLD: Tatoeba {exc}') from exc

    entries, sentences = {}, {}
    duplicates = 0
    for item in selected:
        kind, uid, text = item['kind'], item['sourceId'], item['text']
        row = {k: item[k] for k in ('id', 'level', 'kind', 'text', 'reading', 'meaningVi')}
        label = levels.get((row['level'], kind, label_key(kind, text, row['reading'])))
        if not label:
            raise ValueError(f"HOLD: no matching OpenJLPT label for {row['id']}")
        row.update(source=provenance(names[kind], uid), levelSource=label,
                   readings=readings[kind, uid, text], questions=[])
        if issue := check(row):
            raise ValueError(f"{item['id']}: {issue}")
        index = identity(row)
        if index in entries:
            if entries[index]['meaningVi'] != row['meaningVi'] or entries[index]['level'] != row['level']:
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
    rows, duplicates = build(Path(sys.argv[1]))
    write(rows, Path(sys.argv[2]))
    print(f'items={len(rows)} duplicates={duplicates} questions={sum(len(r["questions"]) for r in rows)}')
