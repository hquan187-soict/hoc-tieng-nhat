"""SP-05.d local fixture using synthetic account sessions and SQLite stores."""

from durability import write_review
from push_probe import apply_ack, pending, push


def setup_notes(db):
    db.executescript("""
        CREATE TABLE notes (
            id TEXT PRIMARY KEY, revision INTEGER NOT NULL,
            body TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE note_conflicts (
            note_id TEXT REFERENCES notes(id), edit_id TEXT, body TEXT NOT NULL,
            PRIMARY KEY(note_id, edit_id)
        );
    """)


def edit_note(db, note_id, base, edit_id, body):
    with db:
        db.execute('BEGIN IMMEDIATE')
        row = db.execute('SELECT revision,deleted FROM notes WHERE id=?', (note_id,)).fetchone()
        if not row or row[1]:
            return 'TOMBSTONED'
        if base != row[0]:
            copy = db.execute('SELECT body FROM note_conflicts WHERE note_id=? AND edit_id=?',
                              (note_id, edit_id)).fetchone()
            if copy and copy[0] != body:
                return 'EDIT_ID_CONFLICT'
            db.execute('INSERT OR IGNORE INTO note_conflicts VALUES (?,?,?)', (note_id, edit_id, body))
            return 'CONFLICT_COPY'
        db.execute('UPDATE notes SET revision=revision+1,body=? WHERE id=?', (body, note_id))
        return 'UPDATED'


def delete_note(db, note_id, revision):
    with db:
        result = db.execute('UPDATE notes SET revision=revision+1,deleted=1 '
                            'WHERE id=? AND revision=? AND deleted=0', (note_id, revision))
        return result.rowcount == 1


class LocalAccounts:
    # shortcut: trusted sign-in in the harness and in-process store isolation.
    # Real identity, local encryption and token revocation belong to later gates.
    def __init__(self, stores, guest, server):
        self.stores = stores
        self.guest = guest
        self.server = server
        self.owner = None
        self.expired = False
        guest.execute('CREATE TABLE IF NOT EXISTS guest_claim (slot INTEGER PRIMARY KEY CHECK(slot=1), owner TEXT NOT NULL)')

    def sign_in(self, owner):
        if owner not in self.stores:
            raise PermissionError('UNKNOWN_FIXTURE_ACCOUNT')
        self.owner = owner
        self.expired = False

    def logout(self):
        self.owner = None

    def expire(self):
        self._store()
        self.expired = True

    def _store(self):
        if self.owner is None:
            raise PermissionError('SIGN_IN_REQUIRED')
        return self.stores[self.owner]

    def review(self, sequence):
        write_review(self._store(), sequence)

    def local_pending(self):
        return pending(self._store())

    def require_live(self):
        if self.owner is None or self.expired:
            raise PermissionError('REAUTH_REQUIRED')

    def sync(self, version=1):
        self.require_live()
        if type(version) is not int or version != 1:
            raise ValueError('UNSUPPORTED_VERSION')
        db = self._store()
        sent = pending(db)
        ack = push(self.server, self.owner, sent)
        apply_ack(db, sent, 200, ack)
        return ack

    def merge_guest(self, lose_ack=False):
        self.require_live()
        with self.guest:
            self.guest.execute('BEGIN IMMEDIATE')
            sent = pending(self.guest)
            if not sent:
                return {'accepted': [], 'duplicates': [], 'rejected': []}
            self.guest.execute('INSERT OR IGNORE INTO guest_claim VALUES (1,?)', (self.owner,))
            bound_owner = self.guest.execute('SELECT owner FROM guest_claim WHERE slot=1').fetchone()[0]
            if bound_owner != self.owner:
                raise PermissionError('GUEST_ALREADY_CLAIMED')
        ack = push(self.server, self.owner, sent)
        if not lose_ack:
            apply_ack(self.guest, sent, 200, ack)
        return ack
