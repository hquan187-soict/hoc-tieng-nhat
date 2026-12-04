"""Exercise the draft Pull/snapshot contract against disposable SQLite data.

This model checks journal transport and local transactions. It implements no
product endpoint, authentication, signature verification or FSRS projection.
"""

import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from uuid import UUID


def review(number):
    return {
        "type": "review.completed",
        "deviceId": str(UUID(int=800)),
        "event": {
            "eventId": str(UUID(int=1000 + number)),
            "type": "review.completed",
            "memoryUnitId": str(UUID(int=900)),
            "deviceSequence": number,
            "occurredAt": "2026-12-01T12:00:00Z",
            "schedulerConfigId": str(UUID(int=901)),
            "contentVersion": 1,
            "outcome": "correct_independent",
            "rating": 3,
        },
    }


def entry(number, previous, change=None, *, token=None):
    return {
        "changeId": str(UUID(int=number)),
        "previousCursor": previous,
        "cursor": token if token is not None else f"fixture-{number}",
        "change": change if change is not None else review(number),
    }


def page(start, *entries, more=False):
    cursor = entries[-1]["cursor"] if entries else start
    return {
        "schemaVersion": 1,
        "fromCursor": start,
        "changes": list(entries),
        "nextCursor": cursor,
        "hasMore": more,
    }


def snapshot(*entries):
    return {
        "schemaVersion": 1,
        "changes": list(entries),
        "cursor": entries[-1]["cursor"] if entries else None,
    }


class ContractError(ValueError):
    pass


def require_fields(value, fields):
    if not isinstance(value, dict) or not set(fields) <= value.keys():
        raise ContractError("missing or invalid journal object")


# shortcut: check required fixture fields here; use the agreed transport schema for the product.
def validate_change(change):
    require_fields(change, ("type",))
    if change["type"] == "review.invalidated":
        require_fields(change, ("targetEventId", "reason"))
        if not all(isinstance(change[key], str) and change[key]
                   for key in ("targetEventId", "reason")):
            raise ContractError("invalid invalidation")
        return
    if change["type"] != "review.completed":
        raise ContractError("unsupported journal change")

    require_fields(change, ("deviceId", "event"))
    event = change["event"]
    text_fields = ("eventId", "memoryUnitId", "schedulerConfigId", "occurredAt")
    int_fields = ("deviceSequence", "contentVersion")
    require_fields(event, (*text_fields, *int_fields, "outcome", "type"))
    if (not isinstance(change["deviceId"], str) or not change["deviceId"]
            or any(not isinstance(event[key], str) or not event[key] for key in text_fields)
            or any(type(event[key]) is not int or event[key] < 1 for key in int_fields)
            or event["type"] != "review.completed"
            or event["outcome"] not in ("correct_independent", "correct_assisted",
                                        "incorrect", "skipped", "ungradable")):
        raise ContractError("invalid completed review")


def journal_rows(entries, cursor, end, prior_cursors=()):
    """Validate cursor links and retain immutable entry identity and payload."""
    if not isinstance(entries, list):
        raise ContractError("journal changes must be an array")
    rows = []
    ids = set()
    cursors = set(prior_cursors)
    cursors.add(cursor)
    for item in entries:
        require_fields(item, ("changeId", "previousCursor", "cursor", "change"))
        change_id, current = item["changeId"], item["cursor"]
        change = item["change"]
        if item["previousCursor"] != cursor:
            raise ContractError("broken journal link")
        if not isinstance(current, str) or not current or current in cursors:
            raise ContractError("reused or empty journal cursor")
        if not isinstance(change_id, str) or not change_id or change_id in ids:
            raise ContractError("invalid or repeated change ID")
        validate_change(change)
        rows.append((change_id, json.dumps(change, sort_keys=True), current))
        ids.add(change_id)
        cursors.add(current)
        cursor = current
    if cursor != end:
        raise ContractError("incorrect continuation cursor")
    return rows


class LocalJournal:
    def __init__(self, db):
        self.db = db
        self.account = "owner-A"
        self.generation = 1
        db.executescript("""
            CREATE TABLE IF NOT EXISTS positions (
                owner TEXT PRIMARY KEY, cursor TEXT
            );
            CREATE TABLE IF NOT EXISTS journal (
                owner TEXT NOT NULL, ordinal INTEGER NOT NULL,
                change_id TEXT NOT NULL, body TEXT NOT NULL, cursor TEXT NOT NULL,
                PRIMARY KEY (owner, ordinal), UNIQUE (owner, change_id), UNIQUE (owner, cursor)
            );
            CREATE TABLE IF NOT EXISTS outbox (
                owner TEXT NOT NULL, event_id TEXT NOT NULL, body TEXT NOT NULL,
                PRIMARY KEY (owner, event_id)
            );
        """)

    def cursor(self, owner):
        row = self.db.execute(
            "SELECT cursor FROM positions WHERE owner = ?", (owner,)
        ).fetchone()
        return row[0] if row else None

    def context(self):
        return self.account, self.generation, self.cursor(self.account)

    def switch_account(self, owner):
        self.account = owner
        self.generation += 1

    def rows(self, owner):
        return self.db.execute(
            "SELECT change_id, body FROM journal WHERE owner = ? ORDER BY ordinal",
            (owner,),
        ).fetchall()

    def pending(self, owner):
        return self.db.execute(
            "SELECT event_id, body FROM outbox WHERE owner = ? ORDER BY event_id",
            (owner,),
        ).fetchall()

    def handle_pull(self, context, status, body):
        if context != self.context():
            raise ContractError("stale request context")
        if status == 410:
            require_fields(body, ("code",))
            if context[2] is None or body["code"] != "CURSOR_EXPIRED":
                raise ContractError("pull did not report an expired request cursor")
            return "snapshot-required"
        if status != 200:
            raise ContractError("pull did not return a page")
        self.install(context, body)
        return "page-applied"

    def install(self, context, response, *, replace=False):
        owner, _, start = context
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            if context != self.context():
                raise ContractError("stale request context")
            fields = ("cursor",) if replace else ("fromCursor", "nextCursor", "hasMore")
            require_fields(response, ("schemaVersion", "changes", *fields))
            if type(response["schemaVersion"]) is not int or response["schemaVersion"] != 1:
                raise ContractError("unsupported journal version")
            known = self.rows(owner)
            if replace:
                end = response["cursor"]
                rows = journal_rows(response["changes"], None, end)
                if [row[:2] for row in rows[:len(known)]] != known:
                    raise ContractError("snapshot rewrites or omits known history")
                self.db.execute("DELETE FROM journal WHERE owner = ?", (owner,))
                offset = 0
            else:
                if response["fromCursor"] != start:
                    raise ContractError("wrong page origin")
                if type(response["hasMore"]) is not bool:
                    raise ContractError("hasMore must be a boolean")
                if response["hasMore"] and not response["changes"]:
                    raise ContractError("empty page cannot have more")
                end = response["nextCursor"]
                prior_cursors = (row[0] for row in self.db.execute(
                    "SELECT cursor FROM journal WHERE owner = ?", (owner,),
                ))
                rows = journal_rows(response["changes"], start, end, prior_cursors)
                offset = len(known)
            self.db.executemany(
                "INSERT INTO journal VALUES (?, ?, ?, ?, ?)",
                [(owner, n, change_id, body, cursor)
                 for n, (change_id, body, cursor) in enumerate(rows, offset + 1)],
            )
            self.db.execute(
                """INSERT INTO positions VALUES (?, ?)
                   ON CONFLICT(owner) DO UPDATE SET cursor = excluded.cursor""",
                (owner, end),
            )


class PullSnapshotContractTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "fixture.sqlite"
        self.open_client()
        self.first = entry(1, None)
        self.second = entry(2, self.first["cursor"])

    def open_client(self):
        self.db = sqlite3.connect(self.path)
        self.addCleanup(self.db.close)
        self.client = LocalJournal(self.db)

    def seed_unsent(self, count=1, owner="owner-A"):
        unsent = [review(50 + n)["event"] for n in range(count)]
        with self.db:
            self.db.executemany(
                "INSERT INTO outbox VALUES (?, ?, ?)",
                [(owner, event["eventId"], json.dumps(event, sort_keys=True))
                 for event in unsent],
            )
        return unsent

    def apply_first(self):
        self.client.install(self.client.context(), page(None, self.first, more=True))

    def assert_local_position(self, expected, row_count, owner="owner-A"):
        self.assertEqual(self.client.cursor(owner), expected)
        self.assertEqual(len(self.client.rows(owner)), row_count)

    def test_pages_continue_in_order(self):
        self.apply_first()
        self.client.install(self.client.context(), page(self.first["cursor"], self.second))
        self.assert_local_position(self.second["cursor"], 2)

    def test_empty_page_keeps_initial_or_current_cursor(self):
        self.client.install(self.client.context(), page(None))
        self.assert_local_position(None, 0)
        self.apply_first()
        self.client.install(self.client.context(), page(self.first["cursor"]))
        self.assert_local_position(self.first["cursor"], 1)

    def test_empty_page_cannot_claim_progress(self):
        wrong_end = dict(page(None), nextCursor="skipped")
        empty_with_more = page(None, more=True)
        for response in (wrong_end, empty_with_more):
            with self.assertRaises(ContractError):
                self.client.install(self.client.context(), response)
            self.assert_local_position(None, 0)

    def test_rejects_cursor_gap_and_invalid_final_cursor(self):
        gap = entry(3, "not-the-first")
        bad_end = dict(page(None, self.first, self.second), nextCursor="fixture-99")
        for response in (page(None, self.first, gap), bad_end):
            with self.assertRaises(ContractError):
                self.client.install(self.client.context(), response)
            self.assert_local_position(None, 0)

    def test_rejects_repeated_cursor_and_change_id(self):
        for duplicate in (
            dict(self.second, cursor=self.first["cursor"]),
            dict(self.second, changeId=self.first["changeId"]),
        ):
            with self.assertRaises(ContractError):
                self.client.install(self.client.context(), page(None, self.first, duplicate))
            self.assert_local_position(None, 0)

    def test_rejects_prior_page_cursor_after_reopen(self):
        self.apply_first()
        self.client.install(self.client.context(), page(self.first["cursor"], self.second))
        self.db.close()
        self.open_client()
        bad = entry(3, self.second["cursor"], token=self.first["cursor"])
        previous = self.client.rows("owner-A")
        with self.assertRaisesRegex(ContractError, "reused"):
            self.client.install(self.client.context(), page(self.second["cursor"], bad))
        self.assert_local_position(self.second["cursor"], 2)
        self.assertEqual(self.client.rows("owner-A"), previous)

    def test_snapshot_installs_new_cursor_chain_for_later_pages(self):
        self.apply_first()
        refreshed = dict(self.first, cursor="new-first")
        newer = dict(self.second, previousCursor="new-first", cursor="new-second")
        self.client.install(self.client.context(), snapshot(refreshed, newer), replace=True)

        repeated = entry(3, newer["cursor"], token=refreshed["cursor"])
        with self.assertRaisesRegex(ContractError, "reused"):
            self.client.install(self.client.context(), page(newer["cursor"], repeated))
        self.assert_local_position(newer["cursor"], 2)

    def test_rejects_incomplete_payload_and_nonboolean_page(self):
        self.seed_unsent()
        pending = self.client.pending("owner-A")
        missing_event = entry(2, self.first["cursor"], {"type": "review.completed"})
        invalidation = entry(2, self.first["cursor"], {
            "type": "review.invalidated", "targetEventId": review(1)["event"]["eventId"],
        })
        for body in (
            page(None, self.first, missing_event),
            page(None, self.first, invalidation),
            dict(page(None, self.first), hasMore="false"),
        ):
            with self.subTest(body=body), self.assertRaises(ContractError):
                self.client.install(self.client.context(), body)
            self.assert_local_position(None, 0)
            self.assertEqual(self.client.pending("owner-A"), pending)

    def test_rejects_invalid_catalog_id_without_mutation(self):
        self.apply_first()
        self.seed_unsent()
        owner = "owner-A"
        rows = self.client.rows(owner)
        pending = self.client.pending(owner)
        for invalid in ("", None, 42):
            with self.subTest(memory_unit_id=invalid):
                change = review(2)
                change["event"]["memoryUnitId"] = invalid
                entry_with_invalid_id = entry(2, self.first["cursor"], change)
                for response, replace in (
                    (page(self.first["cursor"], entry_with_invalid_id), False),
                    (snapshot(self.first, entry_with_invalid_id), True),
                ):
                    with self.assertRaisesRegex(ContractError, "invalid completed review"):
                        self.client.install(self.client.context(), response, replace=replace)
                    self.assert_local_position(self.first["cursor"], 1)
                    self.assertEqual(self.client.rows(owner), rows)
                    self.assertEqual(self.client.pending(owner), pending)

    def test_rejects_unknown_version_or_change_without_advancing(self):
        unknown = dict(self.second, change={"type": "other"})
        for response in (
            dict(page(None, self.first), schemaVersion=2),
            page(None, self.first, unknown),
        ):
            with self.assertRaises(ContractError):
                self.client.install(self.client.context(), response)
            self.assert_local_position(None, 0)

    def test_ignores_page_delivered_after_another_page_commits(self):
        old = self.client.context()
        self.apply_first()
        with self.assertRaisesRegex(ContractError, "stale"):
            self.client.install(old, page(None, self.first))
        self.assert_local_position(self.first["cursor"], 1)

    def test_interrupted_page_rolls_back_journal_and_cursor(self):
        self.seed_unsent()
        pending = self.client.pending("owner-A")
        self.db.execute("""CREATE TRIGGER fail_position BEFORE INSERT ON positions
                           BEGIN SELECT RAISE(ABORT, 'injected failure'); END""")
        with self.assertRaises(sqlite3.IntegrityError):
            self.client.install(self.client.context(), page(None, self.first, self.second))
        self.db.close()
        self.open_client()
        self.assert_local_position(None, 0)
        self.assertEqual(self.client.pending("owner-A"), pending)

    def test_expired_cursor_snapshot_preserves_twenty_pending_and_resumes(self):
        unsent = self.seed_unsent(20)
        self.apply_first()
        pending = self.client.pending("owner-A")
        request = self.client.context()
        self.assertEqual(
            self.client.handle_pull(request, 410, {"code": "CURSOR_EXPIRED"}),
            "snapshot-required",
        )
        self.assert_local_position(self.first["cursor"], 1)
        self.assertEqual(self.client.pending("owner-A"), pending)
        in_snapshot = entry(2, self.first["cursor"], {
            "type": "review.completed",
            "deviceId": str(UUID(int=800)),
            "event": unsent[0],
        })
        self.client.install(self.client.context(), snapshot(self.first, in_snapshot), replace=True)
        self.db.close()
        self.open_client()
        self.assert_local_position(in_snapshot["cursor"], 2)
        self.assertEqual(self.client.pending("owner-A"), pending)
        invalidation = entry(3, in_snapshot["cursor"], {
            "type": "review.invalidated",
            "targetEventId": unsent[0]["eventId"],
            "reason": "fixture correction",
        })
        self.client.install(self.client.context(), page(in_snapshot["cursor"], invalidation))
        self.assert_local_position(invalidation["cursor"], 3)
        self.assertEqual(self.client.pending("owner-A"), pending)

    def test_snapshot_accepts_refreshed_cursor_tokens_with_immutable_prefix(self):
        self.apply_first()
        refreshed = dict(self.first, cursor="fresh-one")
        newer = dict(self.second, previousCursor="fresh-one", cursor="fresh-two")
        self.client.install(self.client.context(), snapshot(refreshed, newer), replace=True)
        self.assert_local_position("fresh-two", 2)

    def test_only_owned_expired_cursor_signal_starts_recovery(self):
        with self.assertRaisesRegex(ContractError, "expired request cursor"):
            self.client.handle_pull(self.client.context(), 410, {"code": "CURSOR_EXPIRED"})
        self.assert_local_position(None, 0)
        self.apply_first()
        request = self.client.context()
        for status, body in (
            (400, {"code": "CURSOR_EXPIRED"}),
            (410, {"code": "WRONG_ERROR"}),
            (410, None),
            (410, []),
            (429, {}),
        ):
            with self.assertRaises(ContractError):
                self.client.handle_pull(request, status, body)
        self.client.switch_account("owner-B")
        with self.assertRaisesRegex(ContractError, "stale"):
            self.client.handle_pull(request, 410, {"code": "CURSOR_EXPIRED"})
        self.assert_local_position(self.first["cursor"], 1)
        self.assert_local_position(None, 0, "owner-B")

    def test_snapshot_rejects_truncation_or_changed_prefix(self):
        self.apply_first()
        changed = dict(self.first, change=review(99))
        for response in (snapshot(), snapshot(changed), dict(snapshot(self.first), cursor="wrong")):
            with self.assertRaises(ContractError):
                self.client.install(self.client.context(), response, replace=True)
            self.assert_local_position(self.first["cursor"], 1)
            self.assertEqual(json.loads(self.client.rows("owner-A")[0][1]), self.first["change"])

    def test_interrupted_snapshot_keeps_readable_old_journal(self):
        self.apply_first()
        self.seed_unsent()
        pending = self.client.pending("owner-A")
        self.db.execute("""CREATE TRIGGER fail_swap BEFORE INSERT ON positions
                           BEGIN SELECT RAISE(ABORT, 'injected failure'); END""")
        with self.assertRaises(sqlite3.IntegrityError):
            self.client.install(self.client.context(), snapshot(self.first, self.second), replace=True)
        self.db.close()
        self.open_client()
        self.assert_local_position(self.first["cursor"], 1)
        self.assertEqual(self.client.pending("owner-A"), pending)
        self.assertEqual(json.loads(self.client.rows("owner-A")[0][1]), self.first["change"])

    def test_snapshot_is_scoped_to_original_account_and_session(self):
        self.seed_unsent(owner="owner-B")
        old_context = self.client.context()
        self.client.switch_account("owner-B")
        pending_b = self.client.pending("owner-B")
        with self.assertRaisesRegex(ContractError, "stale"):
            self.client.install(old_context, snapshot(self.first), replace=True)
        self.assert_local_position(None, 0, "owner-B")
        self.assertEqual(self.client.pending("owner-B"), pending_b)
        self.client.switch_account("owner-A")
        with self.assertRaisesRegex(ContractError, "stale"):
            self.client.install(old_context, snapshot(self.first), replace=True)
        self.assert_local_position(None, 0)

    def test_snapshot_is_rejected_when_pull_advances_during_download(self):
        before = self.client.context()
        self.apply_first()
        with self.assertRaisesRegex(ContractError, "stale"):
            self.client.install(before, snapshot(self.first, self.second), replace=True)
        self.assert_local_position(self.first["cursor"], 1)


if __name__ == "__main__":
    unittest.main()
