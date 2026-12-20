"""Check stable content IDs and versioned history using disposable SQLite packs."""

from contextlib import closing
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from uuid import UUID


MODEL = Path(__file__).resolve().parents[1] / "scripts/fixtures/g3-content-identity.sql"
ITEM_ID, SENSE_ID, UNIT_ID, NEW_SENSE_ID, NEW_UNIT_ID = (
    str(UUID(int=n)) for n in range(1, 6)
)


def make_pack(db, version):
    db.executescript(MODEL.read_text(encoding="utf-8"))
    with db:
        db.execute(
            "INSERT INTO source VALUES (?, ?, ?, ?)",
            ("fixture-source", "fixture-entry-1", "FIXTURE", "Synthetic example"),
        )
        db.execute("INSERT INTO knowledge_item VALUES (?, 'vocabulary')", (ITEM_ID,))
        db.execute("INSERT INTO sense VALUES (?, ?, 'sense-a')", (SENSE_ID, ITEM_ID))
        db.execute("INSERT INTO memory_unit VALUES (?, ?, 'meaning')", (UNIT_ID, SENSE_ID))
        db.execute(
            "INSERT INTO sense_revision VALUES (?, ?, 'fixture-source', ?, 'approved')",
            (f"revision-{version}", SENSE_ID, f"Synthetic wording {version}"),
        )
        db.execute(
            "INSERT INTO release_sense VALUES (?, ?, 'active')",
            (SENSE_ID, f"revision-{version}"),
        )


def immutable_rows(db, table, columns):
    # Identifiers are fixed by the fixture, not taken from content packs.
    return {
        item_id: tuple(values)
        for item_id, *values in db.execute(f"SELECT id, {columns} FROM {table}")
    }


def compare_release_identity(current, candidate):
    """Test an update only. A rollback selects a previously verified release."""
    for table, columns in (
        ("knowledge_item", "kind"),
        ("sense", "item_id, meaning_key"),
        ("memory_unit", "sense_id, dimension"),
        ("source", "upstream_key, license_code, attribution"),
        ("sense_revision", "sense_id, source_id, wording, review_state"),
    ):
        old = immutable_rows(current, table, columns)
        new = immutable_rows(candidate, table, columns)
        if table in ("knowledge_item", "sense", "memory_unit") and old.keys() - new.keys():
            raise ValueError(f"missing stable identity in {table}")
        if any(old[item_id] != new[item_id] for item_id in old.keys() & new.keys()):
            raise ValueError(f"changed immutable identity in {table}")
    old_senses = {row[0] for row in current.execute("SELECT sense_id FROM release_sense")}
    new_senses = {row[0] for row in candidate.execute("SELECT sense_id FROM release_sense")}
    if old_senses - new_senses:
        raise ValueError("previous sense must be present or retired in the candidate")


def history_revision(packs, payload):
    """Use the original content version only; absence is represented explicitly."""
    pack = packs.get(payload["contentVersion"])
    if pack is None:
        return None
    return pack.execute(
        """SELECT r.id, r.wording, r.source_id
           FROM memory_unit u JOIN release_sense p ON p.sense_id = u.sense_id
           JOIN sense_revision r ON r.id = p.revision_id
           WHERE u.id = ?""",
        (payload["memoryUnitId"],),
    ).fetchone()


class ContentIdentityTests(unittest.TestCase):
    def setUp(self):
        self.v1 = self.open_pack(1)
        self.v2 = self.open_pack(2)

    def open_pack(self, version):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        make_pack(db, version)
        return db

    def add_new_sense(self):
        with self.v2:
            self.v2.execute(
                "INSERT INTO sense VALUES (?, ?, 'sense-b')", (NEW_SENSE_ID, ITEM_ID)
            )
            self.v2.execute(
                "INSERT INTO memory_unit VALUES (?, ?, 'meaning')", (NEW_UNIT_ID, NEW_SENSE_ID)
            )
            self.v2.execute(
                """INSERT INTO sense_revision
                   VALUES ('revision-new', ?, 'fixture-source', 'Different meaning', 'approved')""",
                (NEW_SENSE_ID,),
            )
            self.v2.execute(
                "INSERT INTO release_sense VALUES (?, 'revision-new', 'active')",
                (NEW_SENSE_ID,),
            )

    def test_wording_revision_preserves_identity_and_pinned_history(self):
        compare_release_identity(self.v1, self.v2)
        old = {"contentVersion": 1, "memoryUnitId": UNIT_ID}
        new = dict(old, contentVersion=2)
        packs = {1: self.v1, 2: self.v2}
        self.assertEqual(history_revision(packs, old), ("revision-1", "Synthetic wording 1", "fixture-source"))
        self.assertEqual(history_revision(packs, new), ("revision-2", "Synthetic wording 2", "fixture-source"))

    def test_rejects_relabelled_meaning(self):
        with self.v2:
            self.v2.execute("UPDATE sense SET meaning_key = 'changed'")
        with self.assertRaisesRegex(ValueError, "immutable identity in sense"):
            compare_release_identity(self.v1, self.v2)

    def test_semantic_replacement_adds_new_identity_and_preserves_old_history(self):
        self.add_new_sense()
        with self.v2:
            self.v2.execute("UPDATE release_sense SET status = 'retired' WHERE sense_id = ?", (SENSE_ID,))
        compare_release_identity(self.v1, self.v2)
        self.assertEqual(self.v2.execute(
            "SELECT sense_id FROM release_sense WHERE status = 'active'"
        ).fetchall(), [(NEW_SENSE_ID,)])
        old = history_revision({1: self.v1}, {"contentVersion": 1, "memoryUnitId": UNIT_ID})
        self.assertEqual(old[0], "revision-1")

    def test_rejects_existing_unit_pointed_to_different_sense(self):
        self.add_new_sense()
        with self.v2:
            self.v2.execute("UPDATE memory_unit SET dimension = 'reading' WHERE id = ?", (NEW_UNIT_ID,))
            self.v2.execute("UPDATE memory_unit SET sense_id = ? WHERE id = ?", (NEW_SENSE_ID, UNIT_ID))
        with self.assertRaisesRegex(ValueError, "immutable identity in memory_unit"):
            compare_release_identity(self.v1, self.v2)

    def test_rejects_revision_id_reused_for_different_wording(self):
        with self.v2:
            self.v2.execute("DELETE FROM release_sense")
            self.v2.execute("UPDATE sense_revision SET id = 'revision-1'")
            self.v2.execute("INSERT INTO release_sense VALUES (?, 'revision-1', 'active')", (SENSE_ID,))
        with self.assertRaisesRegex(ValueError, "immutable identity in sense_revision"):
            compare_release_identity(self.v1, self.v2)

    def test_rejects_release_pointing_to_revision_from_other_sense(self):
        self.add_new_sense()
        with self.assertRaises(sqlite3.IntegrityError):
            with self.v2:
                self.v2.execute(
                    "UPDATE release_sense SET revision_id = 'revision-new' WHERE sense_id = ?",
                    (SENSE_ID,),
                )

    def test_requires_review_and_source(self):
        for source, state in (("unknown", "approved"), ("fixture-source", "draft")):
            with self.assertRaises(sqlite3.IntegrityError):
                with self.v2:
                    self.v2.execute(
                        "INSERT INTO sense_revision VALUES ('bad', ?, ?, 'Bad data', ?)",
                        (SENSE_ID, source, state),
                    )

    def test_missing_stable_unit_rejected_but_retirement_remains_resolvable(self):
        with self.v2:
            self.v2.execute("UPDATE release_sense SET status = 'retired'")
        compare_release_identity(self.v1, self.v2)
        self.assertIsNotNone(history_revision({2: self.v2}, {"contentVersion": 2, "memoryUnitId": UNIT_ID}))
        with self.v2:
            self.v2.execute("DELETE FROM memory_unit")
        with self.assertRaisesRegex(ValueError, "missing stable identity in memory_unit"):
            compare_release_identity(self.v1, self.v2)

    def test_rollback_keeps_pending_event_learned_in_newer_pack(self):
        self.add_new_sense()
        compare_release_identity(self.v1, self.v2)
        payload = {
            "eventId": str(UUID(int=100)),
            "contentVersion": 2,
            "memoryUnitId": NEW_UNIT_ID,
        }
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "user.sqlite"
            with closing(sqlite3.connect(path)) as userdata, userdata:
                userdata.execute("CREATE TABLE outbox (id TEXT PRIMARY KEY, body TEXT NOT NULL)")
                userdata.execute(
                    "INSERT INTO outbox VALUES (?, ?)",
                    (payload["eventId"], json.dumps(payload, sort_keys=True)),
                )
            expected = path.read_bytes()
            # The active pack has reverted to v1; v2 may be retained for history.
            self.assertIsNone(history_revision({1: self.v1}, payload))
            self.assertEqual(history_revision({1: self.v1, 2: self.v2}, payload)[0], "revision-new")
            self.assertEqual(path.read_bytes(), expected)
            with closing(sqlite3.connect(path)) as userdata:
                event_id, data = userdata.execute("SELECT id, body FROM outbox").fetchone()
            self.assertEqual((event_id, json.loads(data)), (payload["eventId"], payload))


if __name__ == "__main__":
    unittest.main()
