import csv
import json
from pathlib import Path
import unittest
from hashlib import sha256

from p14_n5_trial import BANK, BANK_PIN, EXTENDED, HOLD, PIN, bundle, checked, pack


LOCAL = Path(__file__).resolve().parents[1] / 'build/p14-m2-42ab685'
SHORTLIST = LOCAL / 'owner-gap-503de1c/meaning.tsv'


class N5Trial(unittest.TestCase):
    def test_ten_distinct_reviewed_units(self):
        data = pack()
        checked(data)
        for field in ('id', 'unit', 'revision', 'digest'):
            self.assertEqual(len({row[field] for row in data['rows']}), 10)

    def test_extended_bundle_keeps_original_questions_and_storage_key(self):
        extended, original = json.loads(bundle())
        self.assertEqual(original['pin'], PIN)
        self.assertNotEqual(extended['pin'], PIN)
        self.assertEqual(extended['pack']['rows'][:10], original['pack']['rows'])
        for trial in (extended, original):
            self.assertEqual(sha256(checked(trial['pack'])).hexdigest(), trial['pin'])
        rows = extended['pack']['rows']
        self.assertEqual([r['id'] for r in rows], [f'N5-CAND-V{i:02}/r1' for i in range(1, 31)])
        for field in ('unit', 'revision', 'digest', 'meaning'):
            self.assertEqual(len({row[field] for row in rows}), 30)
        meanings = {row['meaning'] for row in rows}
        for row in rows:
            self.assertTrue(set(row['options']) <= meanings)
            self.assertEqual(row['options'].count(row['meaning']), 1)

    def test_reject_truncated_or_reordered_extension(self):
        data = pack(EXTENDED)
        with self.assertRaises(ValueError):
            checked(dict(data, rows=data['rows'][:10]))
        data['rows'][10], data['rows'][11] = data['rows'][11], data['rows'][10]
        with self.assertRaises(ValueError):
            checked(data)

    @unittest.skipUnless(SHORTLIST.exists(), 'Private local N5 shortlist unavailable')
    def test_private_bank_preserves_legacy_and_selected_questions(self):
        editions = json.loads(bundle(LOCAL))
        self.assertEqual(editions[:2], json.loads(bundle()))
        self.assertEqual(len({e['pin'] for e in editions}), 3)
        data = editions[2]['pack']
        self.assertEqual(data['version'], BANK)
        self.assertEqual(sha256(checked(data)).hexdigest(), BANK_PIN)
        with SHORTLIST.open() as f:
            allowed = {r['id']: r['question_sha256'] for r in csv.DictReader(f, delimiter='\t')
                       if r['proposal'] == 'propose' and r['id'] not in HOLD}
        self.assertEqual([r['id'] for r in data['rows']], list(allowed))
        for r in data['rows']:
            q = dict(kind='meaning', prompt=r['prompt'], choices=r['options'], answer=r['meaning'])
            raw = json.dumps(q, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode()
            self.assertEqual(sha256(raw).hexdigest(), allowed[r['id']])
        data['rows'][0]['source']['version'] = 'other'
        with self.assertRaisesRegex(ValueError, 'digest mismatch'):
            checked(data)

    def test_wrong_version(self):
        with self.assertRaisesRegex(ValueError, 'Wrong version'):
            checked(dict(pack(), version='n5-meaning-v2'))

    def test_missing_item(self):
        data = pack()
        data['rows'].pop()
        with self.assertRaisesRegex(ValueError, 'missing item'):
            checked(data)

    def test_duplicate_answer(self):
        data = pack()
        data['rows'][0]['options'][0] = data['rows'][0]['meaning']
        with self.assertRaisesRegex(ValueError, 'Invalid answer'):
            checked(data)

    def test_wrong_order(self):
        data = pack()
        data['rows'][0]['options'].reverse()
        with self.assertRaisesRegex(ValueError, 'digest mismatch'):
            checked(data)


if __name__ == '__main__':
    unittest.main()
