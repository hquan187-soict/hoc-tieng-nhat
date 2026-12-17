"""Read local OpenJLPT labels and independently checked Tatoeba rights."""
import csv
import hashlib
import json
from pathlib import Path

from catalog import (LEVELS, OPENJLPT, SENTENCE_LICENSES, label_key, sentence_digest,
                     sentence_ok, string)


def labels(folder, selected, meta):
    if meta['version'] != 'v0.2.0' or meta['license'] != 'CC BY-SA 4.0':
        raise ValueError('HOLD: OpenJLPT version/license')
    result = {}
    for level, kind in dict.fromkeys((s['level'], s['kind']) for s in selected):
        if level not in LEVELS or kind not in ('vocabulary', 'kanji'):
            raise ValueError('HOLD: invalid level or kind')
        group = 'kanji' if kind == 'kanji' else 'vocab'
        name = f'{group}/{level.lower()}.json'
        data = (folder / 'openjlpt' / name).read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        hashes = meta.get('sha256')
        if meta['status'] == 'VERIFIED' and (not isinstance(hashes, dict) or hashes.get(name) != digest):
            raise ValueError(f'HOLD: checksum {name}')
        records = json.loads(data)
        if not isinstance(records, list):
            raise ValueError(f'HOLD: {name} must contain an array')
        for number, rec in enumerate(records, 1):
            if not isinstance(rec, dict):
                raise ValueError(f'HOLD: invalid record in {name}')
            text = rec.get('character' if kind == 'kanji' else 'word')
            reading = rec.get('reading')
            if (kind == 'vocabulary' and reading == '' and string(text)
                    and rec.get('level') == level):
                raw = dict(word=text, reading='', level=level)
                result[level, kind, number] = dict(
                    meta, id=f'row:{number}', url=f'{OPENJLPT}/{name}', sha256=digest,
                    classification='community', raw=raw, rawRow=number)
                continue
            if (rec.get('level') != level or not string(text)
                    or (kind == 'vocabulary' and not string(reading))):
                raise ValueError(f'HOLD: invalid label in {name}')
            uid = label_key(kind, text, reading)
            source = dict(meta, id=uid, url=f'{OPENJLPT}/{name}', sha256=digest,
                          classification='community')
            result.setdefault((level, kind, uid), source)
    return result


def selected_tsv(path: Path, wanted, columns):
    found = {}
    with path.open(encoding='utf-8') as stream:
        for row in csv.reader(stream, delimiter='\t', quoting=csv.QUOTE_NONE):
            if not row or row[0] not in wanted:
                continue
            if len(row) != columns or found.setdefault(row[0], row) != row:
                raise ValueError(f'HOLD: ambiguous or malformed {path.name} #{row[0]}')
    missing = wanted - found.keys()
    if missing:
        raise ValueError(f'HOLD: missing {path.name} #{min(missing)}')
    return found


def examples(folder, wanted, meta):
    details = selected_tsv(folder / 'jpn_sentences_detailed.tsv', wanted, 6)
    rights = selected_tsv(folder / 'sentence-rights.tsv', wanted, 6)
    cc0 = {sid for sid, row in rights.items() if row[3] == 'CC0 1.0'}
    public_domain = selected_tsv(folder / 'jpn_sentences_CC0.tsv', cc0, 4) if cc0 else {}
    result = {}
    for sid, (_, lang, sentence, author, _, modified) in details.items():
        _, owner, date, license_name, status, original = rights[sid]
        source = dict(meta, id=sid, url=f'https://tatoeba.org/en/sentences/show/{sid}',
                      author=author, modified=modified, license=license_name,
                      licenseUrl=SENTENCE_LICENSES.get(license_name))
        if (lang != 'jpn' or not string(sentence) or status != meta['status']
                or (author, modified, sentence) != (owner, date, original)
                or not sentence_ok(source)
                or (sid in cc0 and public_domain[sid] != [sid, lang, sentence, modified])):
            raise ValueError(f'HOLD: Tatoeba #{sid}')
        source['sentenceSha256'] = sentence_digest(sentence, source)
        result[sid] = sentence, source
    return result
