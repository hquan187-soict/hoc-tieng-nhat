import copy
import json
import tempfile
import unittest
from pathlib import Path

from catalog import stats
from course import LINES, build, match, read_book, validate


def item(level, kind, i, text, reading=''):
    return dict(id=f'{level.lower()}-{kind}-{i:05}', level=level, kind=kind, text=text, reading=reading or text)


def sample():
    rows, topics, words, lessons = [], {}, {}, []
    for level, count in (('N5', 800), ('N4', 700), ('N3', 2304)):
        first, last = LINES[level]
        topics[level] = list(range(first, last + 1))
        for i in range(count):
            row = item(level, 'vocabulary', i, f'{level}語{i}', f'{level}ご{i}')
            rows.append(row)
            words[row['id']] = level
        for n in topics[level]:
            point = dict(id=f'{level.lower()}-grammar-{n:03}', level=level, kind='grammar', point=f'文{n}')
            rows.append(point)
            lessons.append(dict(n=n, title=f'Bài mẫu {n}', ja=f'文{n}', grammar=[point['id']]))
    return rows, dict(lessons=lessons, topics=topics, words=words, pin={})


class Course(unittest.TestCase):
    def setUp(self):
        self.rows, self.seed = sample()

    def lesson_of(self, course, key):
        return next(x['n'] for x in course['lessons'] if key in x['items'])

    def add(self, *args):
        row = item(*args)
        self.rows.append(row)
        if row['kind'] == 'vocabulary':
            self.seed['words'][row['id']] = row['level']
        return row['id']

    def test_every_item_once_within_level_and_size(self):
        course = build(self.rows, self.seed, {})
        validate(course, self.rows)
        self.assertEqual([x['n'] for x in course['lessons']], list(range(1, 111)))
        placed = [i for x in course['lessons'] for i in x['items']]
        self.assertEqual(sorted(placed), sorted(r['id'] for r in self.rows))
        self.assertEqual(course, build(list(reversed(self.rows)), self.seed, {}))

    def test_book_lesson_wins_only_inside_its_line(self):
        inside = self.add('N5', 'vocabulary', 90001, '塩', 'しお')
        outside = self.add('N5', 'vocabulary', 90002, '空', 'そら')
        course = build(self.rows, self.seed, {('塩', 'しお'): 14, ('空', 'そら'): 30})
        self.assertEqual(self.lesson_of(course, inside), 14)
        self.assertLessEqual(self.lesson_of(course, outside), 25)

    def test_ambiguous_reading_uses_text(self):
        book = {('橋', 'はし'): 23, ('箸', 'はし'): 7}
        self.assertEqual(match(dict(text='橋', reading='はし'), book), (23, True))
        self.assertEqual(match(dict(text='箸', reading='はし'), book), (7, True))
        self.assertEqual(match(dict(text='はし', reading='はし'), book), (7, False))
        self.assertIsNone(match(dict(text='山', reading='やま'), book))

    def test_verb_matches_masu_form(self):
        book = {('食べます', 'たべます'): 6, ('書きます', 'かきます'): 6, ('勉強します', 'べんきょうします'): 4,
                ('来ます', 'きます'): 5}
        for text, reading, n in (('食べる', 'たべる', 6), ('書く', 'かく', 6), ('勉強', 'べんきょう', 4), ('来る', 'くる', 5)):
            self.assertEqual(match(dict(text=text, reading=reading), book), (n, True), text)

    def test_reads_the_book_file(self):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / 'book.yaml'
            path.write_text('- id: [14, 1]\n  kanji: "[お]塩"\n  kana: "[お]しお"\n'
                            '- id: [8, 2]\n  kanji: "静か[な]"\n  kana: "しずか[な]"\n- id: [2, 3]\n  kana: "これ"\n')
            book = read_book(path)
        self.assertEqual(match(dict(text='塩', reading='しお'), book), (14, True))
        self.assertEqual(match(dict(text='静か', reading='しずか'), book), (8, True))
        self.assertEqual(match(dict(text='これ', reading='これ'), book), (2, True))

    def test_overflow_moves_to_next_lesson(self):
        book, keys = {}, []
        for i in range(70):
            keys.append(self.add('N5', 'vocabulary', 90000 + i, f'満{i}', f'まん{i}'))
            book[f'満{i}', f'まん{i}'] = 3
        course = build(self.rows, self.seed, book)
        validate(course, self.rows)
        self.assertEqual({self.lesson_of(course, k) for k in keys}, {3, 4})
        self.assertEqual(sum(k in course['lessons'][2]['items'] for k in keys), 50)

    def test_overflow_at_the_end_of_a_line_moves_back(self):
        book = {}
        for i in range(120):
            self.add('N5', 'vocabulary', 90000 + i, f'満{i}', f'まん{i}')
            book[f'満{i}', f'まん{i}'] = 24 + i % 2
        validate(build(self.rows, self.seed, book), self.rows)

    def test_kanji_follows_a_word_containing_it(self):
        word = self.add('N5', 'vocabulary', 90001, '食べる', 'たべる')
        kanji = self.add('N5', 'kanji', 1, '食', 'しょく')
        lone = self.add('N5', 'kanji', 2, '鬱', 'うつ')
        course = build(self.rows, self.seed, {('食べます', 'たべます'): 6})
        items = course['lessons'][5]['items']
        self.assertEqual(items[items.index(word) + 1], kanji)
        self.assertLessEqual(self.lesson_of(course, lone), 25)

    def test_grammar_closes_the_lesson(self):
        course = build(self.rows, self.seed, {})
        self.assertEqual(course['lessons'][13]['items'][-1], 'n5-grammar-014')

    def test_pin_overrides_book(self):
        key = self.add('N5', 'vocabulary', 90001, '塩', 'しお')
        self.seed['pin'][key] = 9
        self.assertEqual(self.lesson_of(build(self.rows, self.seed, {('塩', 'しお'): 14}), key), 9)

    def test_missing_topic_names_the_word(self):
        self.seed['words'].pop('n3-vocabulary-00007')
        with self.assertRaisesRegex(ValueError, 'n3-vocabulary-00007'):
            build(self.rows, self.seed, {})

    def test_validate_rejects(self):
        good = build(self.rows, self.seed, {})
        words = lambda x: [i for i in x['items'] if '-vocabulary-' in i]
        def swap(c):
            a, b = c['lessons'][0]['items'], c['lessons'][30]['items']
            a[0], b[0] = b[0], a[0]
        def move(c, source, target, count):
            for key in words(c['lessons'][source])[:count]:
                c['lessons'][source]['items'].remove(key)
                c['lessons'][target]['items'].insert(0, key)
        cases = {
            'unknown': lambda c: c['lessons'][0]['items'].append('n5-vocabulary-99999'),
            'duplicate': lambda c: c['lessons'][0]['items'].append(c['lessons'][1]['items'][0]),
            'missing': lambda c: c['lessons'][0]['items'].pop(0),
            'level': swap,
            'small': lambda c: move(c, 0, 1, 13),
            'large': lambda c: (move(c, 0, 1, 10), move(c, 2, 1, 10)),
            'title': lambda c: c['lessons'][0].update(title=' '),
            'numbering': lambda c: c['lessons'].pop(),
        }
        for name, change in cases.items():
            broken = copy.deepcopy(good)
            change(broken)
            with self.subTest(name), self.assertRaises(ValueError):
                validate(broken, self.rows)

    def test_stats_ignores_course_files(self):
        with tempfile.TemporaryDirectory() as root:
            for name in ('course.json', 'course-seed.json'):
                (Path(root) / name).write_text(json.dumps(dict(lessons=[])))
            self.assertEqual(stats(Path(root))[1], [])


if __name__ == '__main__':
    unittest.main()
