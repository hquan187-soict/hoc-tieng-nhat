"""Order words inside lessons, then add furigana, pictures, listening and mini tests to course.json."""
import argparse
import gzip
import json
import random
import re
import xml.etree.ElementTree as ET
from collections import defaultdict
from pathlib import Path

from course import CONTENT, KINDS, catalog, chain, validate

KANJI = re.compile(r'[々一-鿿]')
SPOTS = 10
# Pictures of one group look too similar to tell apart in the same question.
GROUPS = ['1F4E5 1F4E4', '1F3E6 1F3E4 1F3E5 1F3E8 1F3EC 1F3EB 1F3E2 1F3EA 1F3DB 1F3E0 1F3E1 1F3ED', '2709 1F4E7 1F4E8 1F48C 1F4EC',
          '1F4DA 1F4D6 1F4D3 1F4D5 1F4D8 1F4D4 1F4D2 1F5D2', '1F4C4 1F4DD 1F9FE 1F4F0 1F4DC', '1F468 1F9D1-200D-1F393 1F474',
          '1F469 1F475 1F470', '1F467 1F466 1F9D2 1F476', '1F604 1F606 1F60A 1F642 1F970', '1F622 1F62D 1F61F', '1F631 1F632',
          '1F4C5 1F4C6 1F5D3', '1F695 1F697 1F699 1F68C 1F68F', '1F683 1F684 1F685 1F686 1F687 1F689 1F682',
          '1F35A 1F35C 1F372 1F963 1F35B', '1F338 1F490 1F33F 1F331', '1F50D 1F50E', '1F6CD 1F45C 1F45B', '1F4A7 1F4A6 1F30A',
          '1F33E 1F468-200D-1F33E', '1F50A 1F509 1F508', '1F6CF 1F6CC 1F634', '1F3D6 1F30A 1F3DD', '1F48D 1F48E', '1F9D1-200D-2695-FE0F 1F468-200D-2695-FE0F']
GROUP = {code: i for i, line in enumerate(GROUPS) for code in line.split()}


def hira(text):
    return re.sub('[ァ-ヶ]', lambda m: chr(ord(m[0]) - 96), text)


def plain(markup):
    return re.sub(r'\[.*?\]|[|{}]', '', markup)


def lines(name):
    return [x for x in (CONTENT / name).read_text().splitlines() if x.strip()]


def key(kind, short):
    return f'n{short[0]}-{kind}-{short[2:]}'


def dictionary(path):
    """Every valid reading of a spelling, and how common each entry is."""
    readings, common = defaultdict(set), {}
    for _, entry in ET.iterparse(gzip.open(path)):
        if entry.tag != 'entry':
            continue
        kana = [r for r in entry.findall('r_ele')]
        for text in [k.findtext('keb') for k in entry.findall('k_ele')]:
            for r in kana:
                only = [x.text for x in r.findall('re_restr')]
                if not only or text in only:
                    readings[text].add(hira(r.findtext('reb')))
        tags = [x.text for x in entry.iter() if x.tag in ('ke_pri', 're_pri')]
        common[entry.findtext('ent_seq')] = min([int(t[2:]) for t in tags if t.startswith('nf')] or [30 if tags else 60])
        entry.clear()
    return readings, common


def arrange(course, rows, first, common):
    """Easy and common words first. No item changes lesson."""
    known = {r['id']: r for r in rows}
    level = {r['text']: int(r['level'][1]) for r in rows if r['kind'] == 'kanji'}
    for lesson in course['lessons']:
        items = {k: [known[i] for i in lesson['items'] if known[i]['kind'] == k] for k in KINDS}
        rank = {text: i for i, text in enumerate(first.get(lesson['n'], []))}
        if missing := rank.keys() - {r['text'] for r in items['vocabulary']}:
            raise ValueError(f'Lesson {lesson["n"]}: no word {sorted(missing)[0]}')
        own = int(lesson['level'][1])

        def weight(r):
            hard = sum(level.get(c, 0) < own for c in KANJI.findall(r['text']))
            return rank.get(r['text'], 99), common.get(r['source']['id'], 60) + 12 * hard + 2 * len(r['reading']), r['id']
        lesson['items'] = chain(sorted(items['vocabulary'], key=weight), items['kanji'], [r['id'] for r in items['grammar']])


VOICED = dict(zip('かきくけこさしすせそたちつてとはひふへほ', 'がぎぐげござじずぜぞだぢづでどばびぶべぼ'))
VOICED |= {b: a for a, b in VOICED.items()}
KANA_ROWS = ('かきくけこ', 'さしすせそ', 'たちつてと', 'なにぬねの', 'はひふへほ', 'まみむめも', 'らりるれろ', 'がぎぐげご', 'ざじずぜぞ',
             'ばびぶべぼ', 'あいうえお', 'やゆよ')
LONG = 'うくすつぬふむゆるぐずぶぷゅおこそとのほもよろごぞどぼぽょ'


def mishear(text, reading, kanji):
    """Wrong readings a learner could believe, the most tempting first."""
    out = []
    for c in dict.fromkeys(KANJI.findall(text)):
        for a in kanji.get(c, []):
            for b in kanji.get(c, []):
                # A katakana reading is Chinese in origin; learners mix those among themselves.
                if a != b and (hira(b) != b or hira(a) == a) and min(len(a), len(b)) > 1 and reading.count(hira(a)) == 1:
                    out.append(reading.replace(hira(a), hira(b)))
    for i, c in enumerate(reading):
        before, after = reading[:i], reading[i + 1:]
        if c == 'う' and before and before[-1] in LONG or c == 'い' and before and before[-1] in 'けせてねへめれげぜでべぺ':
            out.append(before + after)
        elif c in 'ゅょ' and after[:1] not in ('う', 'っ', 'ん') or not after and c in 'おこそとのほもよろごぞどぼぽ':
            out.append(before + c + 'う' + after)
        if c == 'っ':
            out += [before + 'つ' + after, before + after]
        if c in 'ゅょ':
            out.append(before + 'ゅょ'['ゅょ'.index(c) - 1] + after)
        if before and c in 'くきちつ' and after[:1] and after[0] in 'かきくけこさしすせそたちつてと':
            out.append(before + 'っ' + after)
        if c in VOICED and VOICED[c] not in 'ぢづ':
            out.append(before + VOICED[c] + after)
    # Fallback for short words: move along one kana row.
    for step in (1, 2):
        for i, c in enumerate(reading):
            for row in KANA_ROWS:
                if c in row and reading[i + 1:i + 2] not in ('ゃ', 'ゅ', 'ょ'):
                    out.append(reading[:i] + row[(row.index(c) + step) % len(row)] + reading[i + 1:])
    return list(dict.fromkeys(out))


def senses(row):
    text = re.sub(r'\(.*?\)', '', row['meaningVi'].casefold())
    return {x.strip() for x in re.split('[,;/]', text) if x.strip()}


def distinct(rows):
    """Keep rows whose meanings cannot be mistaken for one another."""
    out, seen = [], []
    for row in rows:
        mine = senses(row)
        if not any(a in b or b in a for a in mine for b in seen) and hira(row['reading']) not in {hira(r['reading']) for r in out}:
            out.append(row)
            seen += mine
    return out


def sets(rows, size, count, order):
    out, left = [], list(rows)
    while len(out) < count:
        order.shuffle(left)
        group = distinct(left)[:size]
        if len(group) < size:
            break
        out.append([r['id'] for r in group])
        left = [r for r in left if r not in group]
    return out


def picture_sets(own, older, codes, order):
    out = []
    for _ in range(12):
        order.shuffle(own)
        group, used = [], set()
        for row in own + older:
            code = codes[row['id']]
            look = GROUP.get(code.removesuffix('-FE0F'), code)
            if look not in used and len(distinct([*group, row])) > len(group):
                group.append(row)
                used.add(look)
            if len(group) == 4:
                break
        if len(group) == 4 and sorted(ids := [r['id'] for r in group]) not in map(sorted, out):
            out.append(ids)
        if len(out) == 3:
            break
    return out


def grammar_table(rows):
    table = {}
    for line in lines('course-grammar.txt'):
        short, rest = line.split(' ', 1)
        markup, *wrong = rest.split(' ; ')
        row = rows[key('grammar', short)]
        found = re.search(r'\{(.+?)\}', markup)
        if plain(markup).replace('？', '?') != row['content'].replace('？', '?'):
            raise ValueError(f'{row["id"]}: sentence differs from the catalog')
        if not found or len({found[1], *wrong}) != 4 or not re.search('Nghĩa của câu là “.+?”', row['explanation']):
            raise ValueError(f'{row["id"]}: needs one blank, three wrong answers and a meaning')
        table[row['id']] = markup, wrong
    return table


def listening_table(rows):
    lesson, ruby = defaultdict(list), {}
    for line in lines('course-listening.txt'):
        short, n, rest = line.split(' ', 2)
        question, *choices = rest.split('|')
        row = rows[key('listening', short)]
        text = {plain(c): c for c in choices}
        if plain(question) != row['question'] or text.keys() != set(row['choices']) or plain(choices[0]) != row['answer']:
            raise ValueError(f'{row["id"]}: question differs from the catalog')
        lesson[int(n)].append(row['id'])
        ruby[row['id']] = '|'.join([question, *(text[c] for c in row['choices'])])
    return lesson, ruby


def picture_table(course, rows, codes):
    out = {}
    for line in lines('course-pictures.txt'):
        n, *pairs = line.split()
        words = {rows[i]['text']: i for i in course['lessons'][int(n) - 1]['items'] if rows[i]['kind'] == 'vocabulary'}
        for pair in pairs:
            text, emoji = pair.split('=')
            out[words[text]] = codes[emoji.replace('\ufe0f', '')]
    return out


def generate(course, rows, readings, codes):
    table = grammar_table(rows)
    listening, ruby = listening_table(rows)
    pictures = picture_table(course, rows, codes)
    kanji = {r['text']: r['readings'] for r in rows.values() if r['kind'] == 'kanji'}
    past = defaultdict(list)
    for lesson in course['lessons']:
        n, level = lesson['n'], lesson['level']
        order = random.Random(n)
        words = [rows[i] for i in lesson['items'] if rows[i]['kind'] == 'vocabulary']
        earlier = [i for x in reversed(course['lessons'][:n - 1]) for i in x['items'] if rows[i]['kind'] == 'grammar']
        older = [r for p in reversed(past[level]) for r in p if r['id'] in pictures][:40]

        def reads(r):
            valid = readings.get(r['text'], set()) | {hira(x) for x in r['readings']}
            wrong = [w for w in mishear(r['text'], hira(r['reading']), kanji) if w not in valid]
            return valid, wrong
        # A typed or chosen reading needs exactly one right answer.
        single = [r for r in words if KANJI.search(r['text']) and len(reads(r)[0]) == 1 and len(r['reading']) > 1]
        order.shuffle(single)
        if len(single) < 4:
            raise ValueError(f'Lesson {n}: only {len(single)} words with one reading')
        chosen = [r for r in single if len(reads(r)[1]) >= 3][:8]
        typed = [r for r in single if r not in chosen and len(r['reading']) < 9][:8]
        while len(typed) < min(4, len(chosen)):
            typed.append(chosen.pop())

        def reading(r):
            return dict(k='reading', id=r['id'], o=[hira(r['reading']), *reads(r)[1][:3]])

        own = [i for i in lesson['items'] if rows[i]['kind'] == 'grammar']
        order.shuffle(own)
        spots = [own[0::3], own[1::3], own[2::3]]
        spare = [i for i in earlier if i not in own][:6]
        order.shuffle(spare)
        for spot in spots:
            if not spot and spare:
                spot.append(spare.pop())
        # Only some sentences can be cut so that a single order is right.
        cut = [i for i in spots[1] if '|' in table[i][0]]
        if not cut:
            for other in (0, 2):
                good = [i for i in spots[other] if '|' in table[i][0]]
                if good:
                    spots[1], spots[other] = spots[other], spots[1]
                    cut = good
                    break
        matches = sets(words, 5, 5, order)
        mine = [r for r in words if r['id'] in pictures]
        shown = picture_sets(mine, older, pictures, order) if mine else []
        blank = lambda ids: [dict(k='blank', id=i, o=table[i][1]) for i in ids]
        test = [
            [dict(k='words', ids=x) for x in matches[:3]],
            [dict(k='pictures', ids=x) for x in shown] or [dict(k='words', ids=x) for x in matches[3:]],
            [reading(r) for r in chosen[::2]],
            blank(spots[0]),
            [dict(k='type', id=r['id']) for r in typed[::2]],
            [dict(k='order', id=i) for i in cut],
            [dict(k='listen', id=i) for i in listening[n]],
            [reading(r) for r in chosen[1::2]],
            blank(spots[2]),
            [dict(k='type', id=r['id']) for r in typed[1::2]],
        ]
        for i, slot in enumerate(test):
            if not slot:
                raise ValueError(f'Lesson {n}: question {i + 1} is empty')
        lesson.update(listening=listening[n], test=test)
        past[level].append(words)
    ruby |= {i: markup for i, (markup, _) in table.items()}
    course.update(ruby=ruby, pictures=pictures)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--dictionary', type=Path, required=True, help='JMdict_e.gz')
    parser.add_argument('--emoji', type=Path, required=True, help='openmoji.json')
    args = parser.parse_args()
    path = CONTENT / 'course.json'
    course, rows = json.loads(path.read_text()), catalog()
    readings, common = dictionary(args.dictionary)
    first = {int(n): words for n, *words in (x.split() for x in lines('course-first.txt'))}
    arrange(course, rows, first, common)
    everything = {r['id']: r for p in sorted(CONTENT.glob('*/*/*.json')) for r in json.loads(p.read_text())}
    codes = {e['emoji'].replace('\ufe0f', ''): e['hexcode'] for e in json.loads(args.emoji.read_text())}
    generate(course, everything, readings, codes)
    validate(course, rows)
    path.write_text(json.dumps(course, ensure_ascii=False))
    print(len(course['pictures']), 'pictures,', len(path.read_bytes()), 'bytes')


if __name__ == '__main__':
    main()
