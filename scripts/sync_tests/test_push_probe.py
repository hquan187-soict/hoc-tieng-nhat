import json
from pathlib import Path
import sqlite3
import tempfile
import unittest

from durability import body, connect, initialize, write_review
from push_probe import apply_ack, initialize_server, pending, push


class PushTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='sp05-push-')
        self.addCleanup(self.temp.cleanup)
        self.client_path = Path(self.temp.name) / 'client.sqlite'
        self.server_path = Path(self.temp.name) / 'server.sqlite'
        initialize(self.client_path)
        initialize_server(self.server_path)
        self.client = connect(self.client_path)
        self.server = connect(self.server_path)
        self.addCleanup(lambda: self.client.close())
        self.addCleanup(lambda: self.server.close())
        for sequence in range(1, 4):
            write_review(self.client, sequence)
        self.sent = pending(self.client)

    def assert_server(self, count, owner='owner-A'):
        events = self.server.execute('SELECT id,body FROM events WHERE owner=? ORDER BY id',
                                     (owner,)).fetchall()
        self.assertEqual(events, [(f'event-{n:03d}', body(n)) for n in range(1, count + 1)])
        changes = self.server.execute('SELECT event_id FROM changes WHERE owner=? ORDER BY cursor',
                                      (owner,)).fetchall()
        self.assertEqual(sorted(changes), [(event_id,) for event_id, _ in events])
        self.assertEqual(self.server.execute('PRAGMA foreign_key_check').fetchall(), [])

    def test_T03_lost_ack_restart_and_repeated_batch(self):
        first = push(self.server, 'owner-A', self.sent)
        self.assertEqual(first['accepted'], [event['eventId'] for event in self.sent])
        # Drop the returned ACK; neither client queue nor event audit may change.
        self.client.close()
        self.server.close()
        self.client = connect(self.client_path)
        self.server = connect(self.server_path)
        self.assertEqual(pending(self.client), self.sent)
        retry = push(self.server, 'owner-A', self.sent)
        self.assertEqual(retry, {'accepted': [], 'duplicates': first['accepted'], 'rejected': []})
        self.assert_server(3)
        apply_ack(self.client, self.sent, 200, retry)
        self.assertEqual(pending(self.client), [])
        apply_ack(self.client, self.sent, 200, retry)
        self.assertEqual(self.client.execute('SELECT count(*) FROM events').fetchone(), (3,))
        self.assertEqual(self.client.execute('SELECT review_count FROM provisional_state').fetchone(), (3,))

    def test_T04_changed_body_and_sequence_collision_preserve_original(self):
        push(self.server, 'owner-A', self.sent)
        changed = dict(self.sent[0], body=body(9))
        collision = dict(self.sent[0], eventId='other-id')
        result = push(self.server, 'owner-A', [changed, collision])
        self.assertEqual([r['code'] for r in result['rejected']], ['CONFLICT', 'CONFLICT'])
        self.assert_server(3)
        # JSON key order/spacing alone is not a changed canonical payload.
        equivalent = dict(self.sent[0], body=json.dumps(json.loads(self.sent[0]['body']), indent=2))
        self.assertEqual(push(self.server, 'owner-A', [equivalent])['duplicates'], ['event-001'])
        push(self.server, 'owner-B', self.sent)
        self.assert_server(3, 'owner-B')
        self.assert_server(3, 'owner-A')

    def test_T05_partial_batch_rejection_reason_and_retry(self):
        batch = [self.sent[0], dict(self.sent[1], body='{'), self.sent[2]]
        result = push(self.server, 'owner-A', batch)
        self.assertEqual(result['accepted'], ['event-001', 'event-003'])
        self.assertEqual(result['rejected'], [{'eventId': 'event-002', 'code': 'INVALID_EVENT'}])
        apply_ack(self.client, batch, 200, result)
        self.assertEqual(pending(self.client), [self.sent[1]])
        # A rejected response for a changed payload does not attach to another local body.
        self.assertEqual(self.client.execute('SELECT * FROM push_rejections').fetchall(), [])
        retry = push(self.server, 'owner-A', pending(self.client))
        apply_ack(self.client, pending(self.client), 200, retry)
        self.assertEqual(pending(self.client), [])
        self.assert_server(3)

    def test_T05_matching_conflict_reason_survives_restart(self):
        push(self.server, 'owner-A', [dict(self.sent[1], body=body(99))])
        result = push(self.server, 'owner-A', self.sent)
        self.assertEqual(result['accepted'], ['event-001', 'event-003'])
        self.assertEqual(result['rejected'], [{'eventId': 'event-002', 'code': 'CONFLICT'}])
        apply_ack(self.client, self.sent, 200, result)
        self.client.close()
        self.client = connect(self.client_path)
        self.assertEqual(pending(self.client), [self.sent[1]])
        self.assertEqual(self.client.execute('SELECT * FROM push_rejections').fetchall(),
                         [('event-002', 'CONFLICT')])
        self.assertEqual(self.server.execute("SELECT body FROM events WHERE owner='owner-A' AND id='event-002'").fetchone(),
                         (body(99),))

    def test_T05_429_503_and_unknown_ack_keep_pending(self):
        for status in (429, 503):
            apply_ack(self.client, self.sent, status, None)
            self.assertEqual(pending(self.client), self.sent)
            self.assert_server(0)
        for ack in ({'accepted': ['unknown'], 'duplicates': [], 'rejected': []},
                    {'accepted': ['event-001'], 'duplicates': ['event-001'], 'rejected': []},
                    {'accepted': [], 'duplicates': [], 'rejected': []}):
            if ack['accepted']:
                with self.assertRaises(ValueError):
                    apply_ack(self.client, self.sent, 200, ack)
            else:
                apply_ack(self.client, self.sent, 200, ack)
            self.assertEqual(pending(self.client), self.sent)

    def test_T05_server_failure_between_event_change_and_commit(self):
        for boundary in ('event', 'change'):
            with self.subTest(boundary=boundary):
                with self.assertRaises(RuntimeError):
                    push(self.server, 'owner-A', self.sent, ('event-002', boundary))
                self.assert_server(1)
                self.assertEqual(pending(self.client), self.sent)
        retry = push(self.server, 'owner-A', self.sent)
        self.assertEqual(retry['duplicates'], ['event-001'])
        self.assertEqual(retry['accepted'], ['event-002', 'event-003'])
        self.assert_server(3)

    def test_T05_client_ack_transaction_failure_keeps_all_pending(self):
        ack = push(self.server, 'owner-A', self.sent)
        self.client.execute("CREATE TRIGGER fail_delete BEFORE DELETE ON outbox "
                            "WHEN OLD.event_id='event-002' BEGIN SELECT RAISE(ABORT,'synthetic failure'); END")
        with self.assertRaises(sqlite3.IntegrityError):
            apply_ack(self.client, self.sent, 200, ack)
        self.assertEqual(pending(self.client), self.sent)
        self.assert_server(3)
        self.client.execute('DROP TRIGGER fail_delete')
        apply_ack(self.client, self.sent, 200, push(self.server, 'owner-A', self.sent))
        self.assertEqual(pending(self.client), [])

    def test_T05_invalid_envelope_and_event_validation(self):
        for batch in ([self.sent[0], self.sent[0]], [{'eventId': 'x'}], self.sent * 40):
            with self.assertRaises(ValueError):
                push(self.server, 'owner-A', batch)
        for sequence in (True, 0, -1, 2**63):
            value = json.loads(body(1))
            value['sequence'] = sequence
            result = push(self.server, 'owner-A', [dict(self.sent[0], body=json.dumps(value))])
            self.assertEqual(result['rejected'][0]['code'], 'INVALID_EVENT')
        self.assert_server(0)

    def test_T05_oversized_sequence_does_not_abort_following_event(self):
        value = json.loads(body(1))
        value['sequence'] = 2**63
        result = push(self.server, 'owner-A',
                      [dict(self.sent[0], body=json.dumps(value)), self.sent[1]])
        self.assertEqual(result, {'accepted': ['event-002'], 'duplicates': [],
                                 'rejected': [{'eventId': 'event-001', 'code': 'INVALID_EVENT'}]})
        self.assertEqual(self.server.execute('SELECT id, body FROM events').fetchall(),
                         [('event-002', body(2))])
