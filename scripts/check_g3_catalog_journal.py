"""C10: pass PostgreSQL E02 pack IDs through the synthetic E12 journal."""

from contextlib import closing
import json
from pathlib import Path
import sqlite3
import sys
import tempfile

from test_g3_sync_contract import LocalJournal, entry, page, review, snapshot


def verify_catalog_journal(folder):
    if not __debug__:
        raise RuntimeError("C10 requires Python assertions")

    v1 = json.loads((folder / "v1.json").read_bytes())
    v2 = json.loads((folder / "v2.json").read_bytes())
    origins = json.loads((folder / "outbox.json").read_bytes())
    assert [origin["contentVersion"] for origin in origins] == [v1["version"], v2["version"]]

    changes = []
    for number, origin in enumerate(origins, start=1):
        change = review(number)
        change["event"]["memoryUnitId"] = origin["memoryUnitId"]
        change["event"]["contentVersion"] = origin["contentVersion"]
        changes.append(change)
    first, second = changes

    pack_history = {
        (pack["version"], item["unitId"]): item["revisionId"]
        for pack in (v1, v2)
        for item in pack["entries"]
    }
    v1_history = {key: revision for key, revision in pack_history.items() if key[0] == v1["version"]}
    owner = "owner-A"
    with tempfile.TemporaryDirectory() as temp:
        path = Path(temp) / "journal.sqlite"
        with closing(sqlite3.connect(path)) as db:
            client = LocalJournal(db)
            with db:
                db.executemany("INSERT INTO outbox VALUES (?, ?, ?)", [
                    (owner, change["event"]["eventId"], json.dumps(change["event"], sort_keys=True))
                    for change in changes
                ])
            pending = client.pending(owner)

            first_page = entry(1, None, first)
            result = client.handle_pull(client.context(), 200, page(None, first_page))
            assert result == "page-applied"
            assert [json.loads(body) for _, body in client.rows(owner)] == [first]
            assert client.pending(owner) == pending
            result = client.handle_pull(client.context(), 410, {"code": "CURSOR_EXPIRED"})
            assert result == "snapshot-required"

            refreshed = entry(1, None, first, token="refreshed-first")
            latest = entry(2, refreshed["cursor"], second, token="refreshed-second")
            client.install(client.context(), snapshot(refreshed, latest), replace=True)

        with closing(sqlite3.connect(path)) as db:
            client = LocalJournal(db)
            assert client.cursor(owner) == latest["cursor"]
            assert client.pending(owner) == pending
            assert [json.loads(body) for _, body in client.rows(owner)] == changes

            events = [json.loads(body)["event"] for _, body in client.rows(owner)]
            history_keys = [(event["contentVersion"], event["memoryUnitId"]) for event in events]
            assert history_keys == [(row["contentVersion"], row["memoryUnitId"]) for row in origins]
            assert [pack_history.get(key) for key in history_keys] == [
                "revision-vocab-v1", "revision-split-a",
            ]
            assert [v1_history.get(key) for key in history_keys] == ["revision-vocab-v1", None]
            result = client.handle_pull(client.context(), 200, page(latest["cursor"]))
            assert result == "page-applied"
            assert client.cursor(owner) == latest["cursor"]
            assert client.pending(owner) == pending
    print("PASS C10 catalog IDs and revisions survive Pull, snapshot, reopen and v1-only history")


if __name__ == "__main__":
    verify_catalog_journal(Path(sys.argv[1]))
