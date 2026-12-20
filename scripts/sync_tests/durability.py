"""Synthetic SP-05.a only: local atomic writes, no FSRS or network."""

import json
import os
import signal
import sqlite3
import sys


def connect(path):
    db = sqlite3.connect(path)
    db.execute('PRAGMA foreign_keys = ON')
    db.execute('PRAGMA journal_mode = WAL')
    db.execute('PRAGMA synchronous = FULL')
    return db


def initialize(path):
    with connect(path) as db:
        db.executescript('''
            CREATE TABLE events (
                id TEXT PRIMARY KEY, body TEXT NOT NULL
            );
            CREATE TABLE provisional_state (
                unit TEXT PRIMARY KEY, review_count INTEGER NOT NULL
            );
            CREATE TABLE outbox (
                event_id TEXT PRIMARY KEY REFERENCES events(id)
            );
            INSERT INTO provisional_state VALUES ('synthetic-unit', 0);
        ''')
    db.close()


def body(sequence, *, origin='synthetic'):
    return json.dumps({'unit': 'synthetic-unit', 'device': f'{origin}-device',
                       'sequence': sequence, 'outcome': 'correct_independent'},
                      sort_keys=True, separators=(',', ':'))


def write_review(db, sequence, crash_at=None, *, origin='synthetic'):
    event_id = f'event-{sequence:03d}' if origin == 'synthetic' else f'{origin}-{sequence:03d}'
    def boundary(name):
        if name == crash_at:
            os.kill(os.getpid(), signal.SIGKILL)

    with db:
        db.execute('BEGIN IMMEDIATE')
        boundary('begin')
        db.execute('INSERT INTO events VALUES (?, ?)',
                   (event_id, body(sequence, origin=origin)))
        boundary('event')
        # shortcut: count is a synthetic state marker; use shared FSRS in 05.c.
        db.execute('UPDATE provisional_state SET review_count = review_count + 1 '
                   'WHERE unit = ?', ('synthetic-unit',))
        boundary('state')
        db.execute('INSERT INTO outbox VALUES (?)', (event_id,))
        boundary('outbox')
    boundary('commit')


if __name__ == '__main__':
    database, mode = sys.argv[1:3]
    connection = connect(database)
    if mode == 'twenty':
        for sequence in range(1, 21):
            write_review(connection, sequence)
        os.kill(os.getpid(), signal.SIGKILL)
    else:
        write_review(connection, 21, mode)
    connection.close()
