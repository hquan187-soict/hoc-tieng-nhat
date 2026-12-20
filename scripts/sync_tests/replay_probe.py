"""SP-05.c SQLite audit/pull fixture for a single synthetic owner."""

from datetime import datetime, timezone
import json

REVIEW_TYPES = ('review', 'manual')


class PullError(ValueError):
    pass


def setup(db, client=False):
    db.execute('CREATE TABLE audit (seq INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, body TEXT NOT NULL)')
    if client:
        db.executescript("""
            CREATE TABLE position (seq INTEGER NOT NULL);
            INSERT INTO position VALUES (0);
            CREATE TABLE projections (unit TEXT PRIMARY KEY, body TEXT NOT NULL);
        """)


def encode(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'))


def append(db, event):
    body = encode(event)
    with db:
        db.execute('BEGIN IMMEDIATE')
        prior = db.execute('SELECT body FROM audit WHERE id=?', (event['id'],)).fetchone()
        if prior:
            if prior[0] != body:
                raise PullError('CONFLICT')
            return
        db.execute('INSERT INTO audit(id,body) VALUES (?,?)', (event['id'], body))


def page(db, after, limit):
    return db.execute('SELECT seq,id,body FROM audit WHERE seq>? ORDER BY seq LIMIT ?',
                      (after, limit)).fetchall()


def cursor(db):
    return db.execute('SELECT seq FROM position').fetchone()[0]


def pull(server, client, limit=2, minimum_cursor=0):
    after = cursor(client)
    if after < minimum_cursor:
        raise PullError('CURSOR_EXPIRED')
    with server:
        server.execute('BEGIN')
        rows = page(server, after, limit)
        if not rows and after != server.execute('SELECT coalesce(max(seq),0) FROM audit').fetchone()[0]:
            raise PullError('CURSOR_GAP')
        return rows


def project(events):
    from fsrs import Card, Rating, Scheduler

    # shortcut: two frozen fixture profiles; D15 must define product config migration.
    schedulers = {revision: Scheduler(desired_retention=retention, enable_fuzzing=False)
                  for revision, retention in ((1, 0.9), (2, 0.85))}
    invalid = set()
    active = []
    skewed = []
    for event in sorted(events, key=lambda e: (e['atMs'], e['id'])):
        if abs(event.get('receivedAtMs', event['atMs']) - event['atMs']) >= 300_000:
            skewed.append(event['id'])
        if event['type'] == 'invalidate':
            version = event['questionVersion']
            invalid.add(version)
            active = [e for e in active if e.get('questionVersion') != version]
        elif event['type'] in REVIEW_TYPES and event.get('questionVersion') not in invalid:
            active.append(event)
        elif event['type'] == 'undo' and active and active[-1]['id'] == event['target']:
            active.pop()

    state = {'ids': [e['id'] for e in active], 'skewed': skewed}
    if active:
        card = Card(card_id=1, due=utc(active[0]['atMs']))
        for event in active:
            card, _ = schedulers[event.get('config', 1)].review_card(
                card, getattr(Rating, event['grade']), review_datetime=utc(event['atMs']))
        state.update(dueMs=round(card.due.timestamp() * 1000), state=card.state.value,
                     learningStep=card.step or 0, stability=card.stability, difficulty=card.difficulty)
    return state


def utc(milliseconds):
    return datetime.fromtimestamp(milliseconds / 1000, tz=timezone.utc)


def apply(client, rows, *, snapshot=False):
    """Apply a page or complete snapshot and update derived state in one transaction."""
    with client:
        client.execute('BEGIN IMMEDIATE')
        after = cursor(client)
        # shortcut: full audit snapshot, no compaction; revisit storage in D30.
        if snapshot:
            if len(rows) < after or rows[:after] != page(client, 0, after):
                raise PullError('SNAPSHOT_HISTORY_CONFLICT')
            rows = rows[after:]
        affected = set()
        for seq, event_id, body in rows:
            if seq != after + 1:
                raise PullError('CURSOR_GAP')
            event = json.loads(body)
            if event_id != event['id']:
                raise PullError('EVENT_ID_MISMATCH')
            if event['type'] in REVIEW_TYPES and (
                    type(event.get('config', 1)) is not int or event.get('config', 1) not in (1, 2)):
                raise PullError('UNSUPPORTED_VERSION')
            client.execute('INSERT INTO audit VALUES (?,?,?)', (seq, event_id, body))
            affected.add(event['unit'])
            after = seq
        if affected:
            audits = [json.loads(row[0]) for row in client.execute('SELECT body FROM audit')]
            for unit in sorted(affected):
                state = project([e for e in audits if e['unit'] == unit])
                client.execute('INSERT OR REPLACE INTO projections VALUES (?,?)', (unit, encode(state)))
            client.execute('UPDATE position SET seq=?', (after,))
