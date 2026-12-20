"""SP-05.b synthetic SQLite server/ACK probe. No network or real Auth."""

import json
import sqlite3

from durability import connect


def initialize_server(path):
    db = connect(path)
    try:
        db.executescript('''
            CREATE TABLE events (
                owner TEXT NOT NULL, id TEXT NOT NULL, device TEXT NOT NULL,
                sequence INTEGER NOT NULL, body TEXT NOT NULL,
                PRIMARY KEY(owner, id), UNIQUE(owner, device, sequence)
            );
            CREATE TABLE changes (
                cursor INTEGER PRIMARY KEY AUTOINCREMENT,
                owner TEXT NOT NULL, event_id TEXT NOT NULL,
                UNIQUE(owner, event_id),
                FOREIGN KEY(owner, event_id) REFERENCES events(owner, id)
            );
        ''')
    finally:
        db.close()


def pending(db):
    return [{'eventId': event_id, 'body': body} for event_id, body in db.execute(
        'SELECT events.id, events.body FROM events JOIN outbox ON events.id = outbox.event_id '
        'ORDER BY events.id')]


def canonical(raw):
    value = json.loads(raw)
    if (not isinstance(value, dict)
            or set(value) != {'unit', 'device', 'sequence', 'outcome'}
            or any(not isinstance(value[key], str) or not value[key]
                   for key in ('unit', 'device'))
            or type(value['sequence']) is not int or not 1 <= value['sequence'] <= 2**63 - 1
            or value['outcome'] not in ('correct_independent', 'correct_assisted', 'incorrect')):
        raise ValueError('invalid synthetic event')
    return value, json.dumps(value, sort_keys=True, separators=(',', ':'))


def push(db, owner, batch, fail_at=None):
    # shortcut: owner is a trusted test argument; real token/RLS validation is 05.e.
    if not isinstance(owner, str) or not owner:
        raise ValueError('owner required')
    if (not isinstance(batch, list) or len(batch) > 100
            or any(not isinstance(event, dict) or set(event) != {'eventId', 'body'}
                   or not isinstance(event['eventId'], str) or not event['eventId']
                   or not isinstance(event['body'], str) for event in batch)
            or len({event['eventId'] for event in batch}) != len(batch)):
        raise ValueError('invalid batch envelope')
    result = {'accepted': [], 'duplicates': [], 'rejected': []}
    for event in batch:
        event_id = event['eventId']
        try:
            value, encoded = canonical(event['body'])
        except (ValueError, TypeError):
            result['rejected'].append({'eventId': event_id, 'code': 'INVALID_EVENT'})
            continue
        try:
            with db:
                db.execute('BEGIN IMMEDIATE')
                existing = db.execute('SELECT body FROM events WHERE owner=? AND id=?',
                                      (owner, event_id)).fetchone()
                if existing:
                    disposition = 'duplicates' if existing[0] == encoded else 'rejected'
                else:
                    db.execute('INSERT INTO events VALUES (?, ?, ?, ?, ?)',
                               (owner, event_id, value['device'], value['sequence'], encoded))
                    if fail_at == (event_id, 'event'):
                        raise RuntimeError('injected before change-log write')
                    db.execute('INSERT INTO changes(owner,event_id) VALUES (?, ?)', (owner, event_id))
                    if fail_at == (event_id, 'change'):
                        raise RuntimeError('injected before commit')
                    disposition = 'accepted'
            # Publish acknowledgement only after the transaction context commits.
            if disposition == 'rejected':
                result['rejected'].append({'eventId': event_id, 'code': 'CONFLICT'})
            else:
                result[disposition].append(event_id)
        except sqlite3.IntegrityError:
            result['rejected'].append({'eventId': event_id, 'code': 'CONFLICT'})
    return result


def apply_ack(db, sent, status, result):
    if status != 200:
        return  # 429/503/ambiguous response retains all pending events.
    submitted = {event['eventId']: event['body'] for event in sent}
    if (not isinstance(result, dict) or set(result) != {'accepted', 'duplicates', 'rejected'}
            or any(not isinstance(result[key], list) for key in result)):
        raise ValueError('invalid ACK')
    acked = result['accepted'] + result['duplicates']
    rejected = result['rejected']
    if (any(not isinstance(item, dict) or set(item) != {'eventId', 'code'}
            or not isinstance(item['code'], str) or not item['code'] for item in rejected)
            or any(not isinstance(event_id, str) for event_id in acked)):
        raise ValueError('invalid ACK items')
    ids = acked + [item['eventId'] for item in rejected]
    if (any(not isinstance(event_id, str) for event_id in ids)
            or len(ids) != len(set(ids)) or not set(ids) <= submitted.keys()):
        raise ValueError('unknown or overlapping ACK IDs')
    with db:
        db.execute('CREATE TABLE IF NOT EXISTS push_rejections '
                   '(event_id TEXT PRIMARY KEY REFERENCES events(id), code TEXT NOT NULL)')
        for event_id in acked:
            db.execute('DELETE FROM outbox WHERE event_id=? AND EXISTS '
                       '(SELECT 1 FROM events WHERE id=? AND body=?)',
                       (event_id, event_id, submitted[event_id]))
        for item in rejected:
            db.execute('INSERT OR REPLACE INTO push_rejections SELECT ?, ? WHERE EXISTS '
                       '(SELECT 1 FROM outbox JOIN events ON events.id=outbox.event_id '
                       'WHERE events.id=? AND events.body=?)',
                       (item['eventId'], item['code'], item['eventId'], submitted[item['eventId']]))
