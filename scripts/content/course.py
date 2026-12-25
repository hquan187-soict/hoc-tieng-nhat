"""Divide the private catalog into 110 lessons. Lesson numbers may follow an external textbook word list."""
import argparse
import json
import re
import unicodedata
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CONTENT = ROOT / 'content'
KINDS = ('vocabulary', 'kanji', 'grammar')
LINES = {'N5': (1, 25), 'N4': (26, 50), 'N3': (51, 110)}
SMALL, LARGE = 20, 50
KANJI_CAP = {'N5': 8, 'N4': 16, 'N3': 12}
MASU = dict(zip('うくぐすつぬぶむる', 'いきぎしちにびみり'))


def forms(text):
    text = unicodedata.normalize('NFKC', text).replace('[な]', '')
    out = {text, re.sub(r'\[.*?\]|\(.*?\)', '', text)}
    out = {re.sub(r'[\s〜～~()\[\]。、・?!…]', '', x) for x in out}
    return {x for x in out | {re.sub('^[おご]', '', x) for x in out} if x}


def read_book(path):
    words, book = [], {}
    for line in Path(path).read_text().splitlines():
        if found := re.match(r'\s*- id: \[(\d+), *\d+\]', line):
            words.append(dict(n=int(found[1])))
        elif words and (found := re.match(r'\s*(kanji|kana): "(.*)"', line)):
            words[-1][found[1]] = found[2]
    for word in words:
        for kana in forms(word.get('kana', '')):
            for text in forms(word['kanji']) if word.get('kanji') else [kana]:
                book[text, kana] = min(word['n'], book.get((text, kana), 999))
    return book


def spellings(row):
    text, kana = (unicodedata.normalize('NFKC', row[k]) for k in ('text', 'reading'))
    out = {(text, kana), (text + 'します', kana + 'します')}
    if text == '来る':
        out.add(('来ます', 'きます'))
    elif text[-1:] == kana[-1:] and kana[-1:] in MASU:
        end = MASU[kana[-1]] + 'ます'
        out.add((text[:-1] + end, kana[:-1] + end))
        if kana[-1] == 'る':
            out.add((text[:-1] + 'ます', kana[:-1] + 'ます'))
        if kana.endswith('する'):
            out.add((text[:-2] + 'します', kana[:-2] + 'します'))
    return out | {tuple(re.sub('^[おご]', '', x) for x in pair) for pair in out}


def match(row, book):
    pairs = spellings(row)
    if found := [book[p] for p in pairs if p in book]:
        return min(found), True
    kana = {k for _, k in pairs}
    found = [n for (_, k), n in book.items() if k in kana]
    return (min(found), False) if found else None


def place_words(level, words, seed, book):
    first, last = LINES[level]
    lessons = {n: [] for n in range(first, last + 1)}
    waiting = []
    for row in words:
        found = match(row, book)
        n = seed['pin'].get(row['id'], found[0] if found else None)
        if n in lessons:
            lessons[n].append(row)
        elif row['id'] in seed['pin']:
            raise ValueError(f'{row["id"]}: pinned outside {level}')
        else:
            waiting.append(row)

    def spill():
        steps = [(n, n + 1) for n in range(first, last)] + [(n, n - 1) for n in range(last, first, -1)]
        for n, target in steps:
            # Pinned words sort first, so they stay.
            lessons[n].sort(key=lambda r: (r['id'] not in seed['pin'], r['id']))
            lessons[target].extend(lessons[n][LARGE:])
            del lessons[n][LARGE:]

    spill()
    for row in waiting:
        choices = seed['topics'].get(seed['words'].get(row['id']))
        if not choices or not set(choices) <= lessons.keys():
            raise ValueError(f'{row["id"]} {row["text"]}: no usable topic')
        lessons[min(choices, key=lambda n: (len(lessons[n]), n))].append(row)
    spill()
    for n in lessons:
        while len(lessons[n]) < SMALL:
            donors = [m for m in lessons if len(lessons[m]) > SMALL]
            if not donors:
                raise ValueError(f'{level}: not enough words')
            donor = min(donors, key=lambda m: (abs(m - n), -len(lessons[m])))
            movable = [r for r in lessons[donor] if r['id'] not in seed['pin']]
            lessons[donor].remove(movable[-1])
            lessons[n].append(movable[-1])
    return {n: sorted(rows, key=lambda r: r['id']) for n, rows in lessons.items()}


def chain(words, kanji, grammar):
    """Each kanji follows the first word that uses it."""
    items, left = [], list(kanji)
    for word in words:
        items.append(word['id'])
        for row in [k for k in left if k['text'] in word['text']]:
            items.append(row['id'])
            left.remove(row)
    return items + [k['id'] for k in left] + grammar


def build(rows, seed, book):
    heads = {x['n']: x for x in seed['lessons']}
    rows = sorted(rows, key=lambda r: r['id'])
    result = []
    for level, (first, last) in LINES.items():
        words = place_words(level, [r for r in rows if r['level'] == level and r['kind'] == 'vocabulary'], seed, book)
        kanji = {n: [] for n in words}
        for row in (r for r in rows if r['level'] == level and r['kind'] == 'kanji'):
            holders = [n for n in words if len(kanji[n]) < KANJI_CAP[level] and
                       any(row['text'] in w['text'] for w in words[n])]
            kanji[holders[0] if holders else min(words, key=lambda n: (len(kanji[n]), n))].append(row)
        for n in range(first, last + 1):
            items = chain(words[n], kanji[n], heads[n]['grammar'])
            result.append(dict(n=n, level=level, title=heads[n]['title'], ja=heads[n]['ja'], items=items))
    return dict(schemaVersion=1, lessons=result)


def validate(course, rows):
    known = {r['id']: r for r in rows}
    lessons = course['lessons']
    if [x['n'] for x in lessons] != list(range(1, 111)):
        raise ValueError('Lessons must run from 1 to 110')
    placed = Counter(i for x in lessons for i in x['items'])
    for name, bad in (('unknown', placed.keys() - known), ('missing', known.keys() - placed),
                      ('duplicate', [i for i, n in placed.items() if n > 1])):
        if bad:
            raise ValueError(f'{len(bad)} {name} items, first {sorted(bad)[0]}')
    for x in lessons:
        first, last = LINES[x['level']]
        words = sum(known[i]['kind'] == 'vocabulary' for i in x['items'])
        if not first <= x['n'] <= last or any(known[i]['level'] != x['level'] for i in x['items']):
            raise ValueError(f'Lesson {x["n"]}: wrong level')
        if not SMALL <= words <= LARGE:
            raise ValueError(f'Lesson {x["n"]}: {words} words')
        if not x['title'].strip() or not x['ja'].strip():
            raise ValueError(f'Lesson {x["n"]}: missing title')
        if 'test' in x and (len(x['test']) != 10 or not all(x['test'])):
            raise ValueError(f'Lesson {x["n"]}: incomplete test')


def catalog():
    return [r for path in sorted(CONTENT.glob('*/*/*.json')) for r in json.loads(path.read_text()) if r['kind'] in KINDS]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--book', type=Path, help='minna-no-ds.yaml')
    parser.add_argument('--show', type=int, metavar='LESSON')
    args = parser.parse_args()
    rows, path = catalog(), CONTENT / 'course.json'
    if args.book:
        seed, book = json.loads((CONTENT / 'course-seed.json').read_text()), read_book(args.book)
        course = build(rows, seed, book)
        validate(course, rows)
        path.write_text(json.dumps(course, ensure_ascii=False))
        for r in rows:
            found = r['kind'] == 'vocabulary' and r['id'] not in seed['pin'] and match(r, book)
            if found and not found[1] and LINES[r['level']][0] <= found[0] <= LINES[r['level']][1]:
                print('reading only', found[0], r['id'], r['text'], r['reading'], r['meaningVi'])
    course = json.loads(path.read_text())
    validate(course, rows)
    known = {r['id']: r for r in rows}
    for x in course['lessons']:
        kinds = Counter(known[i]['kind'] for i in x['items'])
        if args.show is None:
            print(x['level'], x['n'], x['title'], x['ja'], *(kinds[k] for k in KINDS), sep=' · ')
        elif x['n'] == args.show:
            for i in x['items']:
                r = known[i]
                print(r['kind'], r.get('text') or r['point'], r.get('reading', ''), r.get('meaningVi') or r['explanation'], sep=' · ')


if __name__ == '__main__':
    main()
