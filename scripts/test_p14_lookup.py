import unittest
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory

from p14_lookup import KANJI_GZ, KANJI_XML, hold_reason, restore_readings, verified_files


class Lookup(unittest.TestCase):
    def test_ordered_readings_preserve_suffix_prefix_and_okurigana(self):
        full = ['オン', 'よ.む', 'よ.み', '-よ', 'よ-']
        card = dict(id='demo', level='N4', reading='オン', readings=['オン'] + ['よ'] * 4,
                    source={'sha256': KANJI_GZ})
        result = restore_readings(card, full)
        self.assertEqual(result['readings'], full)
        self.assertEqual(result['readingXmlSha256'], KANJI_XML)
        self.assertEqual(card['readings'][1], 'よ')
        for invalid in ([], full[:-1], full[::-1]):
            with self.assertRaises(ValueError):
                restore_readings(card, invalid)

    def test_subset_stays_restricted(self):
        full = ['オン', 'よ', '-よ', 'よ.む']
        for level in ('N3', 'N5'):
            card = dict(id='demo', level=level, reading='オン', readings=['オン', 'よ'],
                        source={'sha256': KANJI_GZ})
            self.assertIs(restore_readings(card, full), card)
            with self.assertRaises(ValueError):
                restore_readings(dict(card, readings=['オン', 'み']), full)

    def test_selection(self):
        credit = dict(status='VERIFIED', publisher='Synthetic', version='v0.2.0', license='CC BY-SA 4.0',
                      url='https://example.invalid/demo', licenseUrl='https://example.invalid/license',
                      id='123', sha256='a' * 64)
        label = dict(credit, classification='community', id='猫|ねこ',
                     url='https://raw.githubusercontent.com/evanclan/OpenJLPT/v0.2.0/data/json/vocab/n5.json')
        row = dict(id='demo', level='N5', kind='vocabulary', text='猫', reading='ねこ', readings=['ねこ'],
                   meaningVi='mèo', source=credit, levelSource=label)
        self.assertEqual(hold_reason(row), 'sense')
        self.assertIsNone(hold_reason(dict(row, source=dict(credit, sense=1))))
        for status in ('FIXTURE', 'HOLD', 'PENDING'):
            self.assertEqual(hold_reason(dict(row, source=dict(credit, sense=1, status=status))), 'source')
        self.assertEqual(hold_reason(dict(row, kind='mock')), 'outside_lookup')

    def test_verify_before_return(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            folder = root / 'candidate'
            folder.mkdir()
            index = root / 'candidate.sha256'
            media = folder / 'last.aiff'
            (folder / 'a.json').write_bytes(b'[]')
            index.write_text(f"{sha256(b'[]').hexdigest()}  candidate/a.json\n"
                             f"{sha256(b'tone').hexdigest()}  candidate/last.aiff\n")
            pin = sha256(index.read_bytes()).hexdigest()
            with self.assertRaises(FileNotFoundError):
                verified_files(root, pin)
            media.write_bytes(b'bad')
            with self.assertRaisesRegex(ValueError, 'Digest'):
                verified_files(root, pin)
            media.write_bytes(b'tone')
            self.assertEqual(verified_files(root, pin), {'candidate/a.json': b'[]'})
            with self.assertRaisesRegex(ValueError, 'Unpinned'):
                verified_files(root, '0' * 64)


if __name__ == '__main__':
    unittest.main()
