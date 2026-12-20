import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import unittest

from durability import body, connect, initialize, write_review
from isolation_probe import LocalAccounts, delete_note, edit_note, setup_notes
from push_probe import initialize_server, pending


class IsolationTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory(prefix='sp05-isolation-')
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.stores = {}
        for name in ('A', 'B', 'guest'):
            initialize(self.root / name)
            self.stores[name] = self.open(name)
        initialize_server(self.root / 'server')
        self.server = self.open('server')
        self.session = self.new_session()

    def open(self, name):
        db = connect(self.root / name)
        self.addCleanup(db.close)
        return db

    def new_session(self):
        return LocalAccounts({key: self.stores[key] for key in ('A', 'B')},
                             self.stores['guest'], self.server)

    def server_rows(self):
        return self.server.execute('SELECT owner,id,body FROM events ORDER BY owner,id').fetchall()

    def test_T10_concurrent_note_edits_copy_and_tombstone(self):
        notes = self.stores['A']
        setup_notes(notes)
        with notes:
            notes.execute("INSERT INTO notes(id,revision,body) VALUES ('n',1,'original')")
        editor_two = self.open('A')
        self.assertEqual(edit_note(notes, 'n', 1, 'a-edit', 'first'), 'UPDATED')
        self.assertEqual(edit_note(editor_two, 'n', 1, 'b-edit', 'second'), 'CONFLICT_COPY')
        self.assertEqual(edit_note(editor_two, 'n', 1, 'b-edit', 'second'), 'CONFLICT_COPY')
        self.assertEqual(edit_note(editor_two, 'n', 1, 'b-edit', 'changed'), 'EDIT_ID_CONFLICT')
        self.assertEqual(notes.execute('SELECT revision,body,deleted FROM notes').fetchall(),
                         [(2, 'first', 0)])
        self.assertEqual(notes.execute('SELECT * FROM note_conflicts').fetchall(),
                         [('n', 'b-edit', 'second')])
        self.assertFalse(delete_note(editor_two, 'n', 1))
        self.assertTrue(delete_note(notes, 'n', 2))
        notes = self.open('A')
        self.assertEqual(edit_note(editor_two, 'n', 2, 'late', 'stale'), 'TOMBSTONED')
        self.assertEqual(edit_note(editor_two, 'n', 3, 'late-new-base', 'stale'), 'TOMBSTONED')
        self.assertEqual(notes.execute('SELECT revision,body,deleted FROM notes').fetchall(),
                         [(3, 'first', 1)])
        self.assertEqual(notes.execute('SELECT * FROM note_conflicts').fetchall(),
                         [('n', 'b-edit', 'second')])

    def test_T11_guest_lost_ack_restart_repeat_and_wrong_owner(self):
        guest = self.stores['guest']
        self.session.sign_in('B')
        self.assertEqual(self.session.merge_guest()['accepted'], [])
        self.assertEqual(guest.execute('SELECT * FROM guest_claim').fetchall(), [])
        for n in (1, 2):
            write_review(guest, n, origin='guest')
        originals = pending(guest)
        self.session.sign_in('A')
        self.session.review(1)
        self.assertEqual(self.session.sync()['accepted'], ['event-001'])
        ids = [event['eventId'] for event in originals]
        self.assertEqual(self.session.merge_guest(lose_ack=True)['accepted'], ids)
        self.assertEqual(pending(guest), originals)
        guest.close()
        guest = self.stores['guest'] = self.open('guest')
        self.server.close()
        self.server = self.open('server')
        self.session = self.new_session()
        self.session.sign_in('B')
        with self.assertRaisesRegex(PermissionError, 'GUEST_ALREADY_CLAIMED'):
            self.session.merge_guest()
        self.assertEqual(self.session.local_pending(), [])
        self.assertEqual(pending(guest), originals)
        self.session.sign_in('A')
        self.assertEqual(self.session.merge_guest()['duplicates'], ids)
        self.assertEqual(self.session.merge_guest()['duplicates'], [])
        self.assertEqual(pending(guest), [])
        self.assertEqual(guest.execute('SELECT id,body FROM events ORDER BY id').fetchall(),
                         [(e['eventId'], e['body']) for e in originals])
        self.assertEqual(self.server_rows(), [('A', 'event-001', body(1))] +
                         [('A', e['eventId'], e['body']) for e in originals])
        self.assertEqual(self.server.execute('SELECT count(*) FROM changes').fetchone(), (3,))

    def test_T11_guest_ack_storage_error_keeps_originals(self):
        guest = self.stores['guest']
        for n in (1, 2):
            write_review(guest, n, origin='guest')
        originals = pending(guest)
        guest.execute("""CREATE TRIGGER fail_ack BEFORE DELETE ON outbox
                         WHEN OLD.event_id='guest-002'
                         BEGIN SELECT RAISE(ABORT,'injected storage failure'); END""")
        self.session.sign_in('A')
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'injected storage failure'):
            self.session.merge_guest()
        self.assertEqual(pending(guest), originals)
        self.assertEqual(len(self.server_rows()), 2)
        guest.execute('DROP TRIGGER fail_ack')
        self.assertEqual(len(self.session.merge_guest()['duplicates']), 2)
        self.assertEqual(pending(guest), [])

    def test_T12_logout_expiry_account_switch_and_reauth(self):
        self.session.sign_in('A')
        self.session.review(1)
        self.session.expire()
        self.session.review(2)
        originals = self.session.local_pending()
        with self.assertRaisesRegex(PermissionError, 'REAUTH_REQUIRED'):
            self.session.sync()
        with self.assertRaisesRegex(PermissionError, 'REAUTH_REQUIRED'):
            self.session.merge_guest()
        self.assertEqual(self.server_rows(), [])
        self.session.logout()
        with self.assertRaisesRegex(PermissionError, 'SIGN_IN_REQUIRED'):
            self.session.local_pending()
        with self.assertRaisesRegex(PermissionError, 'SIGN_IN_REQUIRED'):
            self.session.review(3)
        self.stores['A'].close()
        self.stores['A'] = self.open('A')
        self.session = self.new_session()
        self.session.sign_in('B')
        self.assertEqual(self.session.local_pending(), [])
        self.session.review(1)
        self.assertEqual(self.session.sync()['accepted'], ['event-001'])
        self.assertEqual(self.server_rows(), [('B', 'event-001', body(1))])
        self.session.sign_in('A')
        self.assertEqual(self.session.local_pending(), originals)
        self.assertEqual(self.session.sync()['accepted'], ['event-001', 'event-002'])
        self.assertEqual(self.session.local_pending(), [])
        self.assertEqual(self.server_rows(), [('A', 'event-001', body(1)),
                                             ('A', 'event-002', body(2)),
                                             ('B', 'event-001', body(1))])

    def test_T12_bad_version_body_and_sequence_keep_pending(self):
        self.session.sign_in('A')
        db = self.stores['A']
        bad_sequence = json.loads(body(2))
        bad_sequence['sequence'] = 2**63
        with db:
            db.executemany('INSERT INTO events VALUES (?,?)',
                           [('bad-json', '{'), ('bad-sequence', json.dumps(bad_sequence))])
            db.executemany('INSERT INTO outbox VALUES (?)', [('bad-json',), ('bad-sequence',)])
        self.session.review(3)
        originals = self.session.local_pending()
        for version in (2, True):
            with self.assertRaisesRegex(ValueError, 'UNSUPPORTED_VERSION'):
                self.session.sync(version=version)
        self.assertEqual(self.session.local_pending(), originals)
        self.assertEqual(self.server_rows(), [])
        result = self.session.sync()
        self.assertEqual(result['accepted'], ['event-003'])
        self.assertEqual(result['rejected'], [{'eventId': e['eventId'], 'code': 'INVALID_EVENT'}
                                              for e in originals[:2]])
        self.assertEqual(self.session.local_pending(), originals[:2])
        self.assertEqual(self.server_rows(), [('A', 'event-003', body(3))])
