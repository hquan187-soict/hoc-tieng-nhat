import json
import tempfile
import unittest
from pathlib import Path

from catalog import check, stats
from importer import build, write
from tts import synthesize


class Pipeline(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.root = self.folder / 'out'
        self.sources = {name: dict(status='FIXTURE', license='FIXTURE', version='1',
                                   url='https://example.invalid/' + name)
                        for name in ('jmdict', 'kanjidic2', 'tatoeba', 'jlpt')}
        self.sources['jlpt'].update(version='v0.2.0', license='CC BY-SA 4.0')
        self.manifest = self.folder / 'sources.json'
        self.manifest.write_text(json.dumps(self.sources))
        (self.folder / 'jmdict.xml').write_text("""<JMdict>
        <entry><ent_seq>1</ent_seq><k_ele><keb>猫</keb></k_ele>
        <r_ele><reb>ねこ</reb></r_ele><r_ele><reb>べつ</reb><re_restr>別</re_restr></r_ele></entry>
        <entry><ent_seq>2</ent_seq><k_ele><keb>犬</keb></k_ele><r_ele><reb>いぬ</reb></r_ele></entry>
        </JMdict>""")
        (self.folder / 'kanjidic2.xml').write_text('<kanjidic2>' + ''.join(
            f'<character><literal>{k}</literal><reading_meaning><rmgroup>'
            f'<reading r_type="ja_kun">{v}</reading></rmgroup></reading_meaning></character>'
            for k, v in [('山', 'やま'), ('川', 'かわ')]) + '</kanjidic2>')
        self.detail = self.folder / 'jpn_sentences_detailed.tsv'
        self.detail.write_text('4\tjpn\t猫がいます。\twriter\t2020-01-01\t2020-02-01\n')
        self.rights = self.folder / 'sentence-rights.tsv'
        self.rights.write_text('4\twriter\t2020-02-01\tCC BY 2.0 FR\tFIXTURE\t猫がいます。\n')
        for group, items in [('vocab', [dict(word='犬', reading='いぬ'),
                                        dict(word=' 猫 ', reading='ねこ', examples=['ignore']),
                                        dict(word='猫', reading='ねこ')]),
                             ('kanji', [dict(character='山'), dict(character='川')])]:
            path = self.folder / 'openjlpt' / group
            path.mkdir(parents=True)
            (path / 'n5.json').write_text(json.dumps([dict(item, level='N5') for item in items]))
        (self.folder / 'jlpt.tsv').write_text(
            'id\tlevel\tkind\tsourceId\ttext\treading\tmeaningVi\tsentenceId\n'
            'a\tN5\tvocabulary\t1\t猫\tねこ\tmèo\t4\n'
            'a\tN5\tvocabulary\t1\t猫\tねこ\tmèo\t4\n'
            'b\tN5\tvocabulary\t2\t犬\tいぬ\tchó\t\n'
            'c\tN5\tkanji\t山\t山\tやま\tnúi\t\n'
            'd\tN5\tkanji\t川\t川\tかわ\tsông\t\n')

    def test_round_trip(self):
        rows, skipped = build(self.folder)
        self.assertEqual(skipped, 1)
        self.assertEqual(rows[0]['readings'], ['ねこ'])
        self.assertEqual(rows[0]['questions'][3]['source']['id'], '4')
        self.assertEqual([r['id'] for r in rows], list('abcd'))
        self.assertEqual(rows[0]['levelSource']['id'], '猫|ねこ')
        self.assertEqual(rows[2]['levelSource']['id'], '山')
        source = rows[0]['questions'][3]['source']
        self.assertEqual((source['author'], source['license']), ('writer', 'CC BY 2.0 FR'))
        write(rows, self.root)
        counts, errors = stats(self.root)
        self.assertEqual(errors, [])
        self.assertEqual(counts['N5'], dict(vocabulary=2, kanji=2, questions=13))
        with self.assertRaises(FileExistsError):
            write(rows, self.root)

    def test_hold(self):
        self.sources['jlpt']['status'] = 'HOLD'
        self.manifest.write_text(json.dumps(self.sources))
        with self.assertRaisesRegex(ValueError, 'HOLD'):
            build(self.folder)

    def test_invalid(self):
        rows, _ = build(self.folder)
        a = rows[0]
        self.assertTrue(check(dict(a, reading='べつ')))
        self.assertTrue(check(dict(a, meaningVi='')))
        q = a['questions'][0]
        q.update(answer='いぬ')
        self.assertTrue(check(a))
        q.update(answer='ねこ', choices=['ねこ', ' ねこ'])
        self.assertTrue(check(a))

    def test_draft(self):
        folder = self.root / 'n5/grammar'
        folder.mkdir(parents=True)
        row = dict(id='g', level='N5', point='です', content='犬です。',
                   question='犬（　）。', answer='です', explanation='Dạng lịch sự')
        (folder / 'items.json').write_text(json.dumps([
            row, row, dict(row, answer=[]),
            dict(row, id='g2', content='猫です。', question='猫（　）。')]))
        (folder / 'bad.json').write_text('[')
        counts, errors = stats(self.root)
        self.assertEqual(counts['N5'], dict(grammar=2, questions=2))
        self.assertEqual(len(errors), 3)

    def test_tts_guards(self):
        path = self.folder / 'test.aiff'
        with self.assertRaises(ValueError):
            synthesize(' ', path)
        path.write_bytes(b'existing')
        with self.assertRaises(FileExistsError):
            synthesize('猫', path)
        self.assertEqual(path.read_bytes(), b'existing')

    def test_all_levels(self):
        selection = self.folder / 'jlpt.tsv'
        for level in ('N4', 'N3'):
            selection.write_text(selection.read_text().replace('N5', level).replace('N4', level))
            for group in ('vocab', 'kanji'):
                path = self.folder / 'openjlpt' / group
                (path / f'{level.lower()}.json').write_text(
                    (path / 'n5.json').read_text().replace('N5', level))
            rows, _ = build(self.folder)
            self.assertEqual(rows[0]['levelSource']['classification'], 'community')
            self.assertTrue(rows[0]['levelSource']['url'].endswith(f'/vocab/{level.lower()}.json'))

    def test_label_pin_and_reading(self):
        self.sources['jlpt']['version'] = 'main'
        self.manifest.write_text(json.dumps(self.sources))
        with self.assertRaisesRegex(ValueError, 'HOLD'):
            build(self.folder)
        self.sources['jlpt'].update(version='v0.2.0', status='VERIFIED',
                                    publisher='fixture', licenseUrl='https://example.invalid')
        self.manifest.write_text(json.dumps(self.sources))
        with self.assertRaisesRegex(ValueError, 'HOLD: checksum'):
            build(self.folder)
        self.sources['jlpt']['status'] = 'FIXTURE'
        self.manifest.write_text(json.dumps(self.sources))
        path = self.folder / 'openjlpt/vocab/n5.json'
        path.write_text(json.dumps([dict(word='猫', reading='いぬ', level='N5')]))
        with self.assertRaisesRegex(ValueError, 'HOLD: no matching'):
            build(self.folder)

    def test_sentence_hold(self):
        original = self.rights.read_text()
        for before, after in [('writer', ''), ('writer', 'other'), ('4', '5'),
                              ('CC BY 2.0 FR', ''), ('CC BY 2.0 FR', 'CC BY-ND'),
                              ('FIXTURE', 'HOLD'), ('2020', '2021'), ('猫', '犬')]:
            with self.subTest(after=after):
                self.rights.write_text(original.replace(before, after))
                with self.assertRaisesRegex(ValueError, 'HOLD'):
                    build(self.folder)
        self.rights.unlink()
        with self.assertRaisesRegex(ValueError, 'HOLD'):
            build(self.folder)
        self.assertFalse(self.root.exists())

    def test_duplicate_and_conflicting_sentence(self):
        original = self.detail.read_text()
        self.detail.write_text(original * 2)
        self.assertEqual(len(build(self.folder)[0][0]['questions']), 4)
        self.detail.write_text(original + original.replace('writer', 'other'))
        with self.assertRaisesRegex(ValueError, 'HOLD'):
            build(self.folder)

    def test_cc0_needs_evidence(self):
        self.rights.write_text(self.rights.read_text().replace('CC BY 2.0 FR', 'CC0 1.0'))
        with self.assertRaisesRegex(ValueError, 'HOLD'):
            build(self.folder)
        (self.folder / 'jpn_sentences_CC0.tsv').write_text('4\tjpn\t猫がいます。\t2020-02-01\n')
        rows, _ = build(self.folder)
        q = rows[0]['questions'][3]
        self.assertEqual(q['source']['license'], 'CC0 1.0')
        del q['source']['author']
        write(rows, self.root)
        counts, errors = stats(self.root)
        self.assertEqual(len(errors), 1)
        self.assertEqual(counts['N5']['questions'], 9)

    def test_tampered_metadata(self):
        row = build(self.folder)[0][0]
        q = row['questions'][3]
        q['source']['author'] = 'unrelated'
        self.assertEqual(check(row), 'cloze provenance mismatch')
        q['source']['author'] = 'writer'
        q['prompt'] = '＿＿です。 (mèo)'
        self.assertEqual(check(row), 'cloze provenance mismatch')
        del row['levelSource']['sha256']
        self.assertEqual(check(row), 'levelSource')
