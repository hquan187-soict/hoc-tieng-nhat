from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import json
from pathlib import Path
from sqlite3 import IntegrityError
from tempfile import TemporaryDirectory
from threading import Barrier
import unittest

from durability import connect, initialize, write_review
from push_probe import pending
from replay_probe import PullError, append, apply, cursor, page, pull, setup

GOLDEN = json.loads((Path(__file__).parents[2] / 'packages/fsrs/fixtures/golden-vectors.json').read_text())['replay']


def events():
    converted = []
    for event in GOLDEN['events']:
        event = dict(event, unit='unit-A')
        if event['id'] in ('r4', 'invalidate-1'):
            event['questionVersion'] = 'invalid-v1'
        converted.append(event)
    return converted


def state(db, unit='unit-A'):
    return json.loads(db.execute('SELECT body FROM projections WHERE unit=?', (unit,)).fetchone()[0])


def drain(server, client):
    while rows := pull(server, client):
        apply(client, rows)


class ReplayTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory(prefix='sp05-replay-')
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.server = self.open('server')
        setup(self.server)
        self.a = self.new_client('a')
        self.b = self.new_client('b')

    def open(self, name):
        db = connect(self.root / name)
        self.addCleanup(db.close)
        return db

    def new_client(self, name):
        initialize(self.root / name)
        db = self.open(name)
        setup(db, client=True)
        return db

    def test_T06_concurrent_writers_reverse_arrival_and_restart(self):
        audit = events()
        for event in audit[:-2]:
            append(self.server, event)
        barrier = Barrier(2)

        def writer(event):
            with closing(connect(self.root / 'server')) as db:
                barrier.wait(timeout=5)
                append(db, event)

        with ThreadPoolExecutor(2) as pool:
            list(pool.map(writer, audit[-2:]))
        reverse = self.open('reverse')
        setup(reverse)
        for event in reversed(audit):
            append(reverse, event)
        drain(self.server, self.a)
        drain(self.server, self.b)
        reversed_client = self.new_client('reverse-client')
        drain(reverse, reversed_client)
        self.a.close()
        self.a = self.open('a')
        drain(self.server, self.a)
        self.assertEqual(len(page(self.a, 0, 20)), 10)
        self.assertEqual(sorted(row[1:] for row in page(self.a, 0, 20)),
                         sorted(row[1:] for row in page(reversed_client, 0, 20)))
        actual = state(self.a)
        self.assertEqual(actual, state(self.b))
        self.assertEqual(actual, state(reversed_client))
        self.assertEqual(actual['ids'], GOLDEN['validIds'])
        for key, expected in GOLDEN['expected'].items():
            if key in ('stability', 'difficulty'):
                self.assertAlmostEqual(actual[key], expected, places=8)
            else:
                self.assertEqual(actual[key], expected)

    def test_T07_late_event_newest_undo_and_question_invalidation(self):
        r1, r2, r3, undo, r4, invalid, *_ = events()
        other = dict(r1, id='other', unit='unit-B', questionVersion='invalid-v1')
        for event in (r2, r3, r4, other):
            append(self.server, event)
        drain(self.server, self.a)
        previous = state(self.a, 'unit-B')
        self.a.execute("""CREATE TRIGGER keep_unit_b BEFORE INSERT ON projections
                         WHEN NEW.unit='unit-B' BEGIN SELECT RAISE(ABORT,'unexpected replay'); END""")
        append(self.server, r1)
        drain(self.server, self.a)
        self.assertEqual(state(self.a)['ids'], ['r1', 'r2', 'r3', 'r4'])
        stale_undo = dict(undo, id='stale-undo', atMs=r4['atMs'] + 1, target='r2')
        append(self.server, stale_undo)
        drain(self.server, self.a)
        self.assertEqual(state(self.a)['ids'], ['r1', 'r2', 'r3', 'r4'])
        append(self.server, undo)
        drain(self.server, self.a)
        self.assertEqual(state(self.a)['ids'], ['r1', 'r2', 'r4'])
        append(self.server, invalid)
        drain(self.server, self.a)
        self.assertEqual(state(self.a)['ids'], ['r1', 'r2'])
        self.assertEqual(state(self.a, 'unit-B'), previous)
        self.assertEqual({row[1] for row in page(self.a, 0, 20)},
                         {event['id'] for event in (r1, r2, r3, r4, undo, invalid, stale_undo, other)})

    def test_T08_gap_atomic_rollback_expired_snapshot_preserves_unsent(self):
        for event in events():
            append(self.server, event)
        write_review(self.a, 1)
        unsent = pending(self.a)
        rows = pull(self.server, self.a, limit=3)
        with self.assertRaisesRegex(PullError, 'CURSOR_GAP'):
            apply(self.a, [rows[0], rows[2]])
        self.assertEqual(cursor(self.a), 0)
        self.assertEqual(page(self.a, 0, 20), [])
        self.assertIsNone(self.a.execute('SELECT 1 FROM projections').fetchone())
        self.a.execute("""CREATE TRIGGER fail_projection BEFORE INSERT ON projections
                         BEGIN SELECT RAISE(ABORT,'injected projection failure'); END""")
        with self.assertRaisesRegex(IntegrityError, 'injected projection failure'):
            apply(self.a, rows)
        self.assertEqual(cursor(self.a), 0)
        self.assertEqual(page(self.a, 0, 20), [])
        self.a.execute('DROP TRIGGER fail_projection')
        apply(self.a, rows[:1])
        with self.assertRaisesRegex(PullError, 'CURSOR_EXPIRED'):
            pull(self.server, self.a, minimum_cursor=2)
        snapshot = page(self.server, 0, 20)
        with self.assertRaisesRegex(PullError, 'SNAPSHOT_HISTORY_CONFLICT'):
            apply(self.a, [(1, 'changed', '{}'), *snapshot[1:]], snapshot=True)
        self.assertEqual(cursor(self.a), 1)
        apply(self.a, snapshot, snapshot=True)
        self.a.close()
        self.a = self.open('a')
        drain(self.server, self.b)
        self.assertEqual(cursor(self.a), 10)
        self.assertEqual(cursor(self.b), 10)
        self.assertEqual(state(self.a), state(self.b))
        self.assertEqual(pending(self.a), unsent)
        self.assertEqual(self.a.execute('SELECT review_count FROM provisional_state').fetchone(), (1,))

    def test_T09_config_revision_skew_and_unsupported_version(self):
        audit = [e for e in events() if e['id'] in GOLDEN['validIds']]
        for event in audit:
            append(self.server, event)
        drain(self.server, self.a)
        baseline = state(self.a)
        mixed = self.open('mixed')
        setup(mixed)
        for event in reversed(audit):
            append(mixed, dict(event, config=2) if event['id'] == 'r6' else event)
        drain(mixed, self.b)
        self.assertEqual(state(self.b)['ids'], GOLDEN['validIds'])
        self.assertEqual(state(self.b)['skewed'], ['r5'])
        self.assertNotEqual(state(self.b)['dueMs'], baseline['dueMs'])
        supported = dict(audit[0], id='later-supported')
        unknown = dict(audit[-1], id='later-unknown', config=3)
        append(self.server, supported)
        append(self.server, unknown)
        for snapshot in (False, True):
            rows = page(self.server, 0, 20) if snapshot else pull(self.server, self.a)
            with self.assertRaisesRegex(PullError, 'UNSUPPORTED_VERSION'):
                apply(self.a, rows, snapshot=snapshot)
            self.assertEqual(cursor(self.a), 4)
            self.assertEqual(len(page(self.a, 0, 20)), 4)
            self.assertEqual(state(self.a), baseline)
            self.assertEqual(len(page(self.server, 0, 20)), 6)
