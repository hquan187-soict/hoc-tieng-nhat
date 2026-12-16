"""P14 authoring JSON, separate from the public pack format."""
import hashlib
import json
import re
import sys
import unicodedata
from collections import Counter
from pathlib import Path
from urllib.parse import urlsplit

LEVELS = ('N5', 'N4', 'N3')
AUTHORED = ('content', 'question', 'answer', 'explanation')
DRAFTS = ('grammar', 'reading', 'listening')
FIELDS = {
    'vocabulary': ('text', 'reading', 'meaningVi'),
    'kanji': ('text', 'reading', 'meaningVi'),
    'grammar': ('point', *AUTHORED),
    'reading': AUTHORED,
    'listening': AUTHORED,
    'mock': ('title',),
}


def string(value):
    return isinstance(value, str) and bool(value.strip())


def key(value):
    return ' '.join(unicodedata.normalize('NFKC', value).casefold().split())


def source_ok(source):
    if source == 'original':
        return True
    if not isinstance(source, dict) or not all(string(source.get(k)) for k in
                                               ('url', 'license', 'version', 'id')):
        return False
    try:
        url = urlsplit(source['url'])
        return (url.scheme in ('http', 'https') and bool(url.hostname)
                and source.get('status', 'VERIFIED') in ('VERIFIED', 'FIXTURE')
                and key(source['license']) not in ('hold', 'unknown', 'pending'))
    except ValueError:
        return False


OPENJLPT = 'https://raw.githubusercontent.com/evanclan/OpenJLPT/v0.2.0/data/json'
SENTENCE_LICENSES = {
    'CC BY 2.0 FR': 'https://creativecommons.org/licenses/by/2.0/fr/',
    'CC0 1.0': 'https://creativecommons.org/publicdomain/zero/1.0/',
}


def label_key(kind, text, reading):
    return key(text) if kind == 'kanji' else key(text) + '|' + key(reading)


def label_ok(row):
    source = row.get('levelSource')
    group = 'kanji' if row['kind'] == 'kanji' else 'vocab'
    return (isinstance(source, dict) and source_ok(source)
            and source.get('status') in ('VERIFIED', 'FIXTURE')
            and source['url'] == f"{OPENJLPT}/{group}/{row['level'].lower()}.json"
            and source['version'] == 'v0.2.0' and source['license'] == 'CC BY-SA 4.0'
            and re.fullmatch('[0-9a-f]{64}', source.get('sha256', ''))
            and source.get('classification') == 'community'
            and source['id'] == label_key(row['kind'], row['text'], row['reading']))


def sentence_digest(sentence, source):
    fields = [sentence, *(source.get(k) for k in ('id', 'author', 'modified', 'license'))]
    return hashlib.sha256(json.dumps(fields, ensure_ascii=False).encode()).hexdigest()


def sentence_ok(source):
    if not isinstance(source, dict) or not source_ok(source):
        return False
    return (source.get('status') in ('VERIFIED', 'FIXTURE')
            and re.fullmatch(r'[1-9][0-9]*', source['id'])
            and source['url'] == 'https://tatoeba.org/en/sentences/show/' + source['id']
            and source['license'] in SENTENCE_LICENSES
            and source.get('licenseUrl') == SENTENCE_LICENSES[source['license']]
            and all(string(source.get(k)) and key(source[k]) not in
                    ('unknown', 'hold', 'pending', 'null', r'\n', '-')
                    for k in ('author', 'modified')))


def check_question(q, row):
    if not isinstance(q, dict) or not all(string(q.get(k)) for k in ('prompt', 'answer')):
        return 'prompt/answer'
    options = q.get('choices')
    if not isinstance(options, list) or not 2 <= len(options) <= 8 or not all(map(string, options)):
        return 'choices'
    if len(set(map(key, options))) != len(options) or q['answer'] not in options:
        return 'answer must match one unique choice'
    if row['kind'] in ('vocabulary', 'kanji'):
        expected = {'kana': row['reading'], 'meaning': row['meaningVi'],
                    'writing': row['text'], 'cloze': row['text']}
        if expected.get(q.get('kind')) != q['answer']:
            return 'answer disagrees with entry'
        if q['kind'] == 'kana' and len(set(row['readings']).intersection(options)) != 1:
            return 'multiple readings'
        if q['kind'] == 'cloze':
            suffix = f" ({row['meaningVi']})"
            source = q.get('source')
            if (not q['prompt'].endswith(suffix) or q['prompt'].count('＿＿') != 1
                    or not sentence_ok(source)):
                return 'cloze source/blank'
            sentence = q['prompt'].removesuffix(suffix).replace('＿＿', row['text'])
            if source.get('sentenceSha256') != sentence_digest(sentence, source):
                return 'cloze provenance mismatch'


def check(row):
    if not isinstance(row, dict) or not string(row.get('id')):
        return 'id'
    kind = row.get('kind')
    if not string(kind) or kind not in FIELDS or row.get('level') not in LEVELS:
        return 'kind/level'
    for field in FIELDS[kind]:
        if not string(row.get(field)):
            return field
    if not source_ok(row.get('source', 'original' if kind in DRAFTS else None)):
        return 'source'
    if kind in DRAFTS and 'choices' in row:
        issue = check_question(dict(row, prompt=row['question']), row)
        if issue:
            return issue
    if kind in ('vocabulary', 'kanji'):
        reading = row['reading']
        readings = row.get('readings')
        if (not isinstance(readings, list) or not all(map(string, readings))
                or not re.fullmatch(r'[ぁ-ゖァ-ヺー]+', reading) or reading not in readings):
            return 'reading mismatch'
        if kind == 'kanji' and not re.fullmatch(r'[㐀-鿿𠀀-𯿿]', row['text']):
            return 'kanji'
        if not isinstance(row.get('source'), dict):
            return 'dictionary source'
        if not label_ok(row):
            return 'levelSource'
    questions = row.get('questions', [])
    if not isinstance(questions, list) or (kind == 'mock' and not questions):
        return 'questions'
    for q in questions:
        issue = check_question(q, row)
        if issue:
            return issue


def identity(row):
    kind = row['kind']
    field = 'content' if kind in DRAFTS else FIELDS[kind][0]
    return kind, key(row[field]), key(row.get('reading', '') if kind == 'vocabulary' else '')


def stats(root):
    counts = {level: Counter() for level in LEVELS}
    errors, seen = [], set()
    for path in sorted(root.rglob('*.json')):
        try:
            rows = json.loads(path.read_text())
        except (OSError, ValueError) as exc:
            errors.append(f'{path}: {exc}')
            continue
        parts = path.relative_to(root).parts
        if not isinstance(rows, list):
            rows = [rows]
        for i, row in enumerate(rows):
            if len(parts) >= 3 and parts[1] in DRAFTS and isinstance(row, dict):
                row.setdefault('kind', parts[1])
            try:
                issue = check(row)
            except (TypeError, AttributeError):
                issue = 'invalid field type'
            if not issue and (len(parts) < 3 or parts[0].upper() != row['level'] or parts[1] != row['kind']):
                issue = 'directory mismatch'
            if not issue:
                ids = [('id', key(row['id'])), identity(row)]
                scope = row['id'] if row['kind'] == 'mock' else ''
                ids.extend(('question', scope, key(q['prompt'])) for q in row.get('questions', []))
                if seen.intersection(ids) or len(set(ids)) != len(ids):
                    issue = 'duplicate'
                else:
                    seen.update(ids)
            if issue:
                errors.append(f'{path}[{i}]: {issue}')
                continue
            count = counts[row['level']]
            count[row['kind']] += 1
            if row['kind'] != 'mock':
                count['questions'] += len(row.get('questions', [])) + int(row['kind'] in DRAFTS)
    return counts, errors


if __name__ == '__main__':
    root = Path(sys.argv[1] if len(sys.argv) > 1 else 'content')
    counts, errors = stats(root)
    for level, count in counts.items():
        print(level, *(f'{k}={count[k]}' for k in (*FIELDS, 'questions')))
    for error in errors:
        print(error, file=sys.stderr)
    print(f'validator_errors={len(errors)}')
    sys.exit(bool(errors))
