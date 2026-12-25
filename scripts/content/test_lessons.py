import json
import random
import unittest

from course import CONTENT, chain
from lesson_tests import GROUP, distinct, hira, mishear, picture_sets, plain
from tts import align, tidy


def word(n, text, reading, meaning, **more):
    return dict(id=f'w{n}', kind='vocabulary', text=text, reading=reading, readings=[reading], meaningVi=meaning, **more)


class Pieces(unittest.TestCase):
    def test_kanji_follows_the_first_word_that_uses_it(self):
        words = [word(1, '山', 'やま', 'núi'), word(2, '学生', 'がくせい', 'học sinh'), word(3, '学校', 'がっこう', 'trường')]
        kanji = [dict(id='k1', text='学'), dict(id='k2', text='雨')]
        self.assertEqual(chain(words, kanji, ['g1']), ['w1', 'w2', 'k1', 'w3', 'k2', 'g1'])

    def test_reading_sits_over_the_kanji_only(self):
        self.assertEqual(align('飲み物', 'のみもの'), '飲[の]み物[もの]')
        self.assertEqual(align('お菓子', 'おかし'), 'お菓子[かし]')
        self.assertEqual(align('今日は', 'きょうわ'), '今日は[きょうわ]')

    def test_tidy_fixes_what_the_tokenizer_misreads(self):
        self.assertEqual(tidy([dict(text='私', reading='わたくし'), dict(text='は')]), [dict(text='私', reading='わたし'), dict(text='は')])

    def test_wrong_readings_are_never_the_right_one(self):
        wrong = mishear('学校', 'がっこう', {'学': ['ガク'], '校': ['コウ']})
        self.assertGreaterEqual(len(wrong), 3)
        self.assertEqual(len(wrong), len(set(wrong)))
        self.assertNotIn('がっこう', wrong)

    def test_matching_never_mixes_meanings_that_overlap(self):
        rows = [word(1, '家', 'いえ', 'nhà'), word(2, 'うち', 'うち', 'nhà, gia đình'), word(3, '水', 'みず', 'nước')]
        self.assertEqual([r['id'] for r in distinct(rows)], ['w1', 'w3'])

    def test_a_picture_question_has_no_lookalikes(self):
        rows = [word(i, t, r, m) for i, (t, r, m) in enumerate([('銀行', 'ぎんこう', 'ngân hàng'), ('病院', 'びょういん', 'bệnh viện'),
                ('本', 'ほん', 'sách'), ('水', 'みず', 'nước'), ('犬', 'いぬ', 'chó')])]
        codes = dict(zip([r['id'] for r in rows], ['1F3E6', '1F3E5', '1F4D6', '1F4A7', '1F415']))
        shown = picture_sets(rows, [], codes, random.Random(1))
        self.assertTrue(shown)
        for ids in shown:
            self.assertEqual(len({GROUP.get(codes[i], codes[i]) for i in ids}), 4)


@unittest.skipUnless((CONTENT / 'course.json').exists(), 'private catalog not installed')
class Catalog(unittest.TestCase):
    """Every question of the 110 tests has one right answer that the learner could know."""

    def test_every_question(self):
        course = json.loads((CONTENT / 'course.json').read_text())
        rows = {r['id']: r for p in CONTENT.glob('*/*/*.json') for r in json.loads(p.read_text())}
        done = set()
        for lesson in course['lessons']:
            done |= set(lesson['items'])
            self.assertTrue(lesson['listening'], lesson['n'])
            for slot in (s for spot in lesson['test'] for s in spot):
                where = lesson['n'], slot
                self.assertLessEqual(set(slot.get('ids', [slot.get('id')])) - set(lesson['listening']), done, where)
                match slot['k']:
                    case 'words' | 'pictures':
                        self.assertEqual(len(set(slot['ids'])), 5 if slot['k'] == 'words' else 4, where)
                        if slot['k'] == 'pictures':
                            self.assertEqual(len({course['pictures'][i] for i in slot['ids']}), 4, where)
                    case 'reading':
                        self.assertEqual((slot['o'][0], len(set(slot['o']))), (hira(rows[slot['id']]['reading']), 4), where)
                    case 'blank':
                        markup = course['ruby'][slot['id']]
                        self.assertNotIn(markup.split('{')[1].split('}')[0], slot['o'], where)
                        self.assertEqual(len(set(slot['o'])), 3, where)
                    case 'order':
                        self.assertGreaterEqual(len(course['ruby'][slot['id']].split('|')), 3, where)
                    case 'listen':
                        question, *choices = course['ruby'][slot['id']].split('|')
                        self.assertEqual([plain(c) for c in choices], rows[slot['id']]['choices'], where)
                        self.assertEqual(len(choices), 4, where)


if __name__ == '__main__':
    unittest.main()
