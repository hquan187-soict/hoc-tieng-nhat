"""Run: python3 -m unittest discover -s scripts/sync_tests -v"""

from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import unittest

from durability import body, connect, initialize, write_review


class DurabilityTests(unittest.TestCase):
    def assert_snapshot(self, path, count):
        db = connect(path)
        try:
            expected = [(f'event-{n:03d}', body(n)) for n in range(1, count + 1)]
            self.assertEqual(db.execute('SELECT id, body FROM events ORDER BY id').fetchall(), expected)
            self.assertEqual(db.execute('SELECT event_id FROM outbox ORDER BY event_id').fetchall(),
                             [(event_id,) for event_id, _ in expected])
            self.assertEqual(db.execute('SELECT unit, review_count FROM provisional_state').fetchall(),
                             [('synthetic-unit', count)])
            self.assertEqual(db.execute('PRAGMA integrity_check').fetchone(), ('ok',))
            self.assertEqual(db.execute('PRAGMA foreign_key_check').fetchall(), [])
        finally:
            db.close()

    def killed_writer(self, path, boundary):
        result = subprocess.run([sys.executable, str(Path(__file__).with_name('durability.py')),
                                 str(path), boundary], capture_output=True, text=True, timeout=10)
        self.assertEqual(result.returncode, -signal.SIGKILL, result.stderr)

    def test_T01_crash_at_each_write_boundary(self):
        for boundary in ('begin', 'event', 'state', 'outbox', 'commit'):
            with self.subTest(boundary=boundary), tempfile.TemporaryDirectory(prefix='sp05-t01-') as folder:
                path = Path(folder) / 'synthetic.sqlite'
                initialize(path)
                db = connect(path)
                for sequence in range(1, 21):
                    write_review(db, sequence)
                db.close()
                self.killed_writer(path, boundary)
                self.assert_snapshot(path, 21 if boundary == 'commit' else 20)
                # Recovery must also allow the next valid transaction.
                db = connect(path)
                write_review(db, 22 if boundary == 'commit' else 21)
                db.close()
                self.assert_snapshot(path, 22 if boundary == 'commit' else 21)

    def test_T02_twenty_reviews_survive_process_kill(self):
        with tempfile.TemporaryDirectory(prefix='sp05-t02-') as folder:
            path = Path(folder) / 'synthetic.sqlite'
            initialize(path)
            self.killed_writer(path, 'twenty')
            self.assert_snapshot(path, 20)
            self.assert_snapshot(path, 20)


if __name__ == '__main__':
    unittest.main()
