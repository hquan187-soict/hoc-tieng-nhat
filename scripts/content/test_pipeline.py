import hashlib
import json
import tempfile
import unittest
from pathlib import Path

from catalog import check, stats
from importer import build, generate, write
from tts import RATE, sentences, synthesize, timeline
from catalog import valid_segments


class Pipeline(unittest.TestCase):
    def test_sentence_timeline(self):
        parts = sentences('猫。犬！？鳥！魚')
        self.assertEqual(parts, ['猫。', '犬！？', '鳥！', '魚'])
        segments = timeline(zip(parts, [RATE, RATE // 2, RATE, RATE]))
        self.assertEqual([(s['start'], s['end']) for s in segments], [(0, 1), (1, 1.5), (1.5, 2.5), (2.5, 3.5)])
        text = ''.join(parts)
        item = dict(content=text, audio=dict(durationSeconds=3.5, transcriptSha256=hashlib.sha256(text.encode()).hexdigest()))
        self.assertTrue(valid_segments(item))
        item['segments'] = segments
        self.assertTrue(valid_segments(item))
        segments[1]['start'] = 0.9
        self.assertFalse(valid_segments(item))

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
        self.base_xml = (self.folder / 'jmdict.xml').read_text()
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
        path = self.folder / 'test.m4a'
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

    def supplement(self, *, internal=True, extra_entry='', sense='<sense><gloss>tea</gloss></sense>'):
        path = self.folder / 'jmdict.xml'
        entry = '<entry><ent_seq>3</ent_seq><r_ele><reb>おちゃ</reb></r_ele>' + sense + '</entry>'
        path.write_text(self.base_xml.replace('</JMdict>', entry + extra_entry + '</JMdict>'))
        for name in ('jmdict', 'kanjidic2'):
            data = (self.folder / (name + '.xml')).read_bytes()
            self.sources[name]['sha256'] = hashlib.sha256(data).hexdigest()
        self.manifest.write_text(json.dumps(self.sources))
        path = self.folder / 'openjlpt/vocab/n5.json'
        path.write_text(json.dumps([dict(word='おちゃ', reading='', level='N5')]))
        table = self.folder / 'jlpt.tsv'
        header = table.read_text().splitlines()[0].split('\tclassification')[0] + '\tclassification\trawRow\tsense\n'
        table.write_text(header + 't\tN5\tvocabulary\t3\tおちゃ\tおちゃ\ttrà\t\tcommunity\t1\t1\n')
        if internal:
            with table.open('a') as output:
                output.write('k\tN5\tkanji\t山\t山\tやま\tnúi\t\tinternal\t\t\n')
        rec = dict(id='k', level='N5', kind='kanji', sourceId='山', text='山', reading='やま',
                   meaningVi='núi', sense='', reason='basic signs', topic='travel', pool='shortlist')
        return self.pin([rec])

    def pin(self, items):
        path = self.folder / 'internal.json'
        path.write_text(json.dumps(dict(version='test1', items=items)))
        return hashlib.sha256(path.read_bytes()).hexdigest()

    def test_two_routes(self):
        rows, _ = build(self.folder, self.supplement())
        a, b = rows
        self.assertEqual(a['levelSource']['raw'], dict(word='おちゃ', reading='', level='N5'))
        self.assertEqual(a['levelSource']['id'], 'row:1')
        self.assertEqual(b['levelSource']['ucs'], 'U+5C71')
        self.assertNotIn('url', b['levelSource'])
        write(rows, self.root)
        self.assertFalse(stats(self.root)[1])
        for row, field in [(a, 'raw'), (a, 'readingSource'), (b, 'reason'), (b, 'sha256')]:
            label = row['levelSource'].copy()
            del label[field]
            self.assertEqual(check(dict(row, levelSource=label)), 'levelSource')
        for row in rows:
            self.assertEqual(check(dict(row, level='N4')), 'levelSource')
            self.assertEqual(check(dict(row, levelSource=dict(row['levelSource'],
                             classification='official'))), 'levelSource')

    def test_internal_vocab_without_openjlpt(self):
        self.supplement()
        del self.sources['jlpt']
        self.manifest.write_text(json.dumps(self.sources))
        table = self.folder / 'jlpt.tsv'
        table.write_text(table.read_text().replace('community\t1\t1', 'internal\t\t1'))
        items = json.loads((self.folder / 'internal.json').read_text())['items']
        items.append(dict(items[0], id='t', kind='vocabulary', sourceId='3', text='おちゃ',
                          reading='おちゃ', meaningVi='trà', sense='1'))
        rows, _ = build(self.folder, self.pin(items))
        self.assertEqual(rows[0]['levelSource']['sense'], 1)
        for field, value in [('pool', 'reserve'), ('level', 'N4'), ('reason', ''), ('reading', 'ちゃ')]:
            with self.subTest(field=field), self.assertRaises(ValueError):
                build(self.folder, self.pin([items[0], dict(items[1], **{field: value})]))

    def test_missing_pins_and_duplicates(self):
        digest = self.supplement()
        with self.assertRaisesRegex(ValueError, 'ledger checksum'):
            build(self.folder)
        table = self.folder / 'jlpt.tsv'
        original = table.read_text()
        for change in [original + original.splitlines()[1] + '\n',
                       original.replace('community', 'internal'),
                       original.replace('community', 'unknown'),
                       original.replace('おちゃ\tおちゃ', 'おちゃ\tおち'),
                       original.replace('community\t1', 'community\t2'),
                       original.replace('k\tN5', 't\tN5')]:
            table.write_text(change)
            with self.assertRaises(ValueError):
                build(self.folder, digest)
        table.write_text(original)
        with (self.folder / 'jmdict.xml').open('a') as f:
            f.write(' ')
        with self.assertRaisesRegex(ValueError, 'checksum'):
            build(self.folder, digest)

    def test_ambiguous_kana_outside_selection(self):
        other = '<entry><ent_seq>4</ent_seq><r_ele><reb>おちゃ</reb></r_ele></entry>'
        self.supplement(internal=False, extra_entry=other)
        with self.assertRaisesRegex(ValueError, 'ambiguous'):
            build(self.folder)

    def test_sense_restrictions(self):
        for tag in ('stagk', 'stagr'):
            with self.subTest(tag=tag):
                self.supplement(internal=False, sense=f'<sense><{tag}>別</{tag}><gloss>x</gloss></sense>')
                with self.assertRaisesRegex(ValueError, 'HOLD: sense'):
                    build(self.folder)

    def test_raw_and_legacy_cross_level_collision(self):
        self.supplement(internal=False)
        rows, _ = build(self.folder)
        write(rows, self.root)
        old = dict(rows[0], id='old', text='お茶', level='N4')
        legacy = dict(self.sources['jlpt'], id='お茶|おちゃ', classification='community',
                      url='https://raw.githubusercontent.com/evanclan/OpenJLPT/v0.2.0/data/json/vocab/n4.json',
                      sha256='1' * 64)
        old['levelSource'] = legacy
        self.assertIsNone(check(old))
        write([old], self.root)
        self.assertIn('duplicate ent_seq', stats(self.root)[1][0])

    def test_raw_provenance_and_restriction(self):
        self.supplement(internal=False)
        raw = self.folder / 'openjlpt/vocab/n5.json'
        for change in ['おちゃ ', 'おちゃ/茶']:
            raw.write_text(json.dumps([dict(word=change, reading='', level='N5')]))
            with self.assertRaises(ValueError):
                build(self.folder)
        self.supplement(internal=False)
        xml = self.folder / 'jmdict.xml'
        xml.write_text(xml.read_text().replace('<reb>おちゃ</reb>', '<reb>おちゃ</reb><re_restr>別</re_restr>'))
        self.sources['jmdict']['sha256'] = hashlib.sha256(xml.read_bytes()).hexdigest()
        self.manifest.write_text(json.dumps(self.sources))
        with self.assertRaisesRegex(ValueError, 'ambiguous'):
            build(self.folder)

    def test_mixed_generation_and_legacy_reading(self):
        self.supplement(internal=False)
        path = self.folder / 'openjlpt/vocab/n5.json'
        path.write_text(json.dumps(json.loads(path.read_text()) + [dict(word='犬', reading='いぬ', level='N5')]))
        table = self.folder / 'jlpt.tsv'
        with table.open('a') as f:
            f.write('d\tN5\tvocabulary\t2\t犬\tいぬ\tchó\t\tcommunity\t\t\n')
        rows, _ = build(self.folder)
        self.assertEqual([q['kind'] for q in rows[0]['questions']], ['meaning'])
        self.assertEqual(rows[0]['questions'][0]['prompt'], 'Từ おちゃ nghĩa là gì?')
        self.assertEqual([q['kind'] for q in rows[1]['questions']], ['kana', 'meaning', 'writing'])
        rows[0]['questions'][0]['answer'] = 'いぬ'
        self.assertTrue(check(rows[0]))
        table.write_text(table.read_text().replace('community\t1\t1', 'community\t\t1'))
        with self.assertRaisesRegex(ValueError, 'no matching'):
            build(self.folder)

    def test_distractors_vary_and_replay(self):
        base = build(self.folder)[0][0]

        def make():
            rows = [dict(base, id=f't{i}', text=word, reading=word, readings=[word],
                         levelSource=dict(base['levelSource'], id=f'{word}|{word}'),
                         meaningVi=f'mục {i}', questions=[])
                    for i, word in enumerate('あいうえおかきくけこさし')]
            generate(rows, {})
            return [next(q for q in r['questions'] if q['kind'] == 'meaning') for r in rows]

        questions = make()
        self.assertEqual(questions, make())
        wrong = [set(q['choices']) - {q['answer']} for q in questions]
        self.assertTrue(all(len(options) == 3 for options in wrong))
        self.assertGreater(len(set.union(*wrong)), 4)
