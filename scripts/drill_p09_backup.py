#!/usr/bin/env python3
"""Exercise an owner-only backup against product migrations with local fixtures."""

from base64 import b64encode
from contextlib import contextmanager
from datetime import datetime
from hashlib import sha256
import hmac
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import time
from uuid import uuid4


ROOT = Path(__file__).resolve().parents[1]
IMAGE = "public.ecr.aws/supabase/postgres:17.12.0.006"
OWNER = "90000000-0000-4000-8000-000000000001"
OTHER = "90000000-0000-4000-8000-000000000002"
SESSION = "90000000-0000-4000-8000-000000000003"
NEW_SESSION = "90000000-0000-4000-8000-000000000004"
CONFIG = "90000000-0000-4000-8000-000000000005"
DEVICE = "90000000-0000-4000-8000-000000000006"
OTHER_SESSION = "90000000-0000-4000-8000-000000000008"
OTHER_DEVICE = "90000000-0000-4000-8000-000000000009"
OUTSIDER = "90000000-0000-4000-8000-000000000010"
OUTSIDER_SESSION = "90000000-0000-4000-8000-000000000011"
# Public fixture strings. This drill never accepts an account or a real key.
PASSPHRASE = "public-p09-fixture-passphrase"
SIGNING_KEY = b"public-p09-fixture-manifest-and-ledger-key"
TABLES = {
    "sync_device": "id",
    "scheduler_config": "id",
    "review_event": "id",
    "review_invalidation": "target_event_id",
    "review_journal": "position",
}
FIXTURE_ISSUER = "http://127.0.0.1:54321/auth/v1"
EXERCISE_ENTRIES = ROOT / "packages/content/fixtures/p06-exercises.json"
MIGRATIONS = sorted((ROOT / "supabase/migrations").glob("*.sql"))
SEED = (ROOT / "supabase/seed.sql").read_bytes()
SCHEMA = sha256(b"\n".join(path.read_bytes() for path in MIGRATIONS)).hexdigest()


def run(*args, data=None):
    return subprocess.run(args, input=data, stdout=subprocess.PIPE, check=True, timeout=60).stdout


def sql(container, statement, role="postgres"):
    return run("docker", "exec", "-i", container, "psql", "-qXAt", "-v", "ON_ERROR_STOP=1",
               "-U", role, "-d", "postgres", data=statement.encode()).decode().strip()


@contextmanager
def database(label, migrations=MIGRATIONS, *, persistent=False, seed=True):
    name = f"htn-p09-{label}-{uuid4().hex[:10]}"
    storage = ["--rm", "--tmpfs", "/var/lib/postgresql/data"]
    if persistent:
        name = "htn-content-local"
        storage = ["--label", "htn.catalog=local"]
        if run("docker", "ps", "-a", "--filter", "name=^/htn-content-local$",
               "--filter", "label=htn.catalog=local", "--format", "{{.Names}}").strip() == name.encode():
            run("docker", "start", name)
            run("docker", "exec", name, "sh", "-ec",
                'until pg_isready -h 127.0.0.1 -U postgres >/dev/null; do sleep 1; done')
            yield name
            return
    run("docker", "run", "--detach", "--pull=never", "--network=none", "--name", name, *storage, "--env", "POSTGRES_HOST_AUTH_METHOD=trust", IMAGE,
        "postgres", "-D", "/etc/postgresql", "-c", "track_commit_timestamp=on")
    try:
        # The image's bootstrap database accepts only socket connections.
        run("docker", "exec", name, "sh", "-ec",
            'for i in $(seq 1 50); do if pg_isready -h 127.0.0.1 -U postgres >/dev/null; then exit 0; fi; sleep 1; done; exit 1')
        # Auth server is absent. The fixture supplies the session row shape and JWT accessor.
        sql(name, """
CREATE TABLE auth.sessions (id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES auth.users(id));
GRANT SELECT, INSERT ON auth.sessions TO postgres;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT nullif(current_setting('request.jwt.claims', true), '')::jsonb;
$$;
""", role="supabase_admin")
        for path in migrations:
            sql(name, path.read_text())
        if seed:
            sql(name, SEED.decode())
        yield name
    finally:
        if not persistent:
            run("docker", "stop", "-t", "5", name)


def claims(expression, owner=OWNER, session=SESSION, aal="aal1"):
    claim = json.dumps({
        "iss": FIXTURE_ISSUER, "aud": "authenticated", "sub": owner,
        "role": "authenticated", "session_id": session, "aal": aal,
    })
    return (f"SET ROLE authenticated; SET request.jwt.claim.sub = '{owner}'; "
            f"SET request.jwt.claims = '{claim}'; SELECT {expression};")


def user_rows(owner, session):
    return (f"INSERT INTO auth.users(id) VALUES ('{owner}');"
            f"INSERT INTO htn_private.account_access(user_id) VALUES ('{owner}');"
            f"INSERT INTO auth.sessions(id,user_id) VALUES ('{session}','{owner}');")


def event(number, owner=OWNER):
    return {
        "schemaVersion": 1, "eventId": str(uuid4()) if owner == OTHER else f"90000000-0000-4000-8000-{90 + number:012d}",
        "type": "review.completed", "memoryUnitId": "fixture-unit", "deviceSequence": number,
        "occurredAt": f"2026-01-01T00:00:0{number}Z", "schedulerConfigId": CONFIG,
        "contentVersion": 1, "outcome": "correct_independent", "rating": 3,
    }


def push(item, device=DEVICE):
    return f"public.htn_sync_push('{device}', gen_random_uuid(), '{json.dumps([item])}'::jsonb)"


def capture(container):
    fields = [f"'{table}', (SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY {key}), '[]'::jsonb) "
              f"FROM public.{table} t WHERE owner_id = '{OWNER}')" for table, key in TABLES.items()]
    return json.loads(sql(container, "SELECT jsonb_build_object(" + ", ".join(fields) + ");"))


def encode(value):
    return json.dumps(value, separators=(",", ":"), sort_keys=True).encode()


def sql_json(value):
    payload = b64encode(encode(value)).decode("ascii")
    return f"convert_from(decode('{payload}','base64'),'UTF8')::jsonb"


def owner_rows(session):
    return user_rows(OWNER, session) + f"UPDATE htn_private.account_access SET is_owner=true WHERE user_id='{OWNER}';"


def install_exercise_release(container, entries, *, preflight=False):
    version = int(sql(container, f"SELECT htn_private.build_content_release({sql_json(entries)});"))
    read = claims(f"public.htn_content_pack({version})", session=NEW_SESSION if preflight else SESSION)
    if preflight:
        # Verify the catalog before restoring any rows. Leave no account behind.
        read = "BEGIN;" + owner_rows(NEW_SESSION) + read + "ROLLBACK;"
    pack = json.loads(sql(container, read))
    assert sha256(pack["payload"].encode()).hexdigest() == pack["sha256"]
    return version, pack["sha256"]


def sign(data, key=SIGNING_KEY):
    return hmac.digest(key, data, "sha256")


def gpg(home, *args, data, passphrase=PASSPHRASE):
    return run("gpg", "--homedir", str(home), "--batch", "--quiet", "--no-symkey-cache", "--pinentry-mode",
               "loopback", "--passphrase", passphrase, "--output", "-", *args, data=data)


@contextmanager
def gpg_home():
    # Keep macOS Unix socket paths short and isolate the agent from the user.
    with TemporaryDirectory(prefix="htn-p09-gpg-", dir="/tmp") as home:
        try:
            yield Path(home)
        finally:
            run("gpgconf", "--homedir", home, "--kill", "gpg-agent")


def verify(archive, manifest, signature, ledger, ledger_signature, home, passphrase=PASSPHRASE, *,
           signing_key=SIGNING_KEY):
    if not hmac.compare_digest(sign(manifest, signing_key), signature):
        raise ValueError("manifest authentication failed")
    meta = json.loads(manifest)
    if (meta["source"], meta["owner"], meta["schema"], meta["seed"], meta["size"], meta["sha256"]) != (
        "p09-local-fixture", OWNER, SCHEMA, sha256(SEED).hexdigest(), len(archive), sha256(archive).hexdigest()
    ):
        raise ValueError("snapshot scope, version or digest mismatch")
    if ledger is None or not hmac.compare_digest(sign(ledger, signing_key), ledger_signature):
        raise ValueError("ledger unavailable or unauthenticated")
    deletion = json.loads(ledger)
    if deletion["source"] != meta["source"] or deletion["watermark"] != 2:
        raise ValueError("ledger does not cover the trusted cutoff")
    if OWNER in deletion["deleted"]:
        raise ValueError("owner was deleted after snapshot")
    if not passphrase:
        raise ValueError("fixture passphrase unavailable")
    data = json.loads(gpg(home, "--decrypt", data=archive, passphrase=passphrase))
    if set(data) != set(TABLES) or any(row["owner_id"] != OWNER for rows in data.values() for row in rows):
        raise ValueError("snapshot is outside owner scope")
    if data["review_journal"][-1]["cursor"] != meta["cursor"]:
        raise ValueError("cursor mismatch")
    return meta, data


def import_owner(container, data):
    commands = ["BEGIN;", owner_rows(NEW_SESSION)]
    for table in TABLES:
        value = b64encode(encode(data[table])).decode()
        commands.append(f"INSERT INTO public.{table} SELECT * FROM jsonb_populate_recordset(NULL::public.{table}, "
                        f"convert_from(decode('{value}', 'base64'), 'UTF8')::jsonb);")
    sql(container, "\n".join([*commands, "COMMIT;"]))


def rejected(label, action):
    try:
        action()
    except (ValueError, subprocess.CalledProcessError):
        print(f"PASS refused {label}", flush=True)
        return
    raise AssertionError(f"accepted invalid {label}")


def drill(work, check_restored=None):
    entries = json.loads(EXERCISE_ENTRIES.read_text())
    question = entries[0]["questions"][0]
    with database("source") as source, gpg_home() as home:
        sql(source, owner_rows(SESSION) + user_rows(OTHER, OTHER_SESSION) + user_rows(OUTSIDER, OUTSIDER_SESSION) +
            f"UPDATE htn_private.account_access SET is_admin = true WHERE user_id = '{OUTSIDER}';")
        version, pack_sha256 = install_exercise_release(source, entries)
        revision = f"p06-{version}-{question['id']}"
        exercise = {**event(1), "contentVersion": version, "questionRevisionId": revision,
                    "memoryUnitId": question["unitId"], "mode": "recall"}
        other_event = event(1, OTHER)
        assert json.loads(sql(source, claims(push(other_event, OTHER_DEVICE), OTHER, OTHER_SESSION)))["accepted"]
        sql(source, claims(f"public.htn_memory_configure('{CONFIG}', 0.92)"))
        for generation in (1, 2):
            item = exercise if generation == 1 else event(generation)
            assert json.loads(sql(source, claims(push(item))))["accepted"] == [item["eventId"]]
            if generation == 2:
                assert json.loads(sql(source, claims(f"public.htn_memory_undo('{item['eventId']}')")))["eventId"] == item["eventId"]
                assert json.loads(sql(source, claims(f"public.htn_memory_invalidate_question('{revision}')",
                                                     OUTSIDER, OUTSIDER_SESSION, aal="aal2")))["invalidated"] == 1
            data = capture(source)
            assert len(data["review_event"]) == generation and len(data["scheduler_config"]) == 1
            archive = gpg(home, "--cipher-algo", "AES256", "--symmetric", data=encode(data))
            tail = data["review_journal"][-1]
            commit_at = sql(source, f"SELECT pg_xact_commit_timestamp(xmin) FROM public.review_journal "
                                    f"WHERE owner_id = '{OWNER}' AND cursor = '{tail['cursor']}';")
            meta = encode({"source": "p09-local-fixture", "owner": OWNER, "schema": SCHEMA,
                           "seed": sha256(SEED).hexdigest(), "generation": generation, "cursor": tail["cursor"],
                           "catalog_version": version, "catalog_sha256": pack_sha256,
                           "invalid_revisions": [revision] if generation == 2 else [],
                           "commit_at": commit_at, "size": len(archive), "sha256": sha256(archive).hexdigest()})
            for extension, value in (("gpg", archive), ("json", meta), ("mac", sign(meta))):
                (work / f"owner-{generation}.{extension}").write_bytes(value)
        assert json.loads(sql(source, claims(push(event(3)))))["accepted"]
        latest = capture(source)
        assert len(latest["review_event"]) == 3
        later_cursor = latest["review_journal"][-1]["cursor"]
        incident = float(sql(source, "SELECT extract(epoch FROM clock_timestamp());"))
    print("Source removed before restore; both generations read from ciphertext on disk.", flush=True)

    ledger = encode({"source": "p09-local-fixture", "watermark": 2, "deleted": [OTHER]})
    with gpg_home() as home:
        archive, meta, signature = [(work / f"owner-2.{ext}").read_bytes() for ext in ("gpg", "json", "mac")]
        stale = encode({**json.loads(ledger), "watermark": 1})
        revoked = encode({**json.loads(ledger), "deleted": [OWNER, OTHER]})
        rejected("altered manifest", lambda: verify(archive, meta + b" ", signature, ledger, sign(ledger), home))
        rejected("altered ciphertext", lambda: verify(archive[:-1], meta, signature, ledger, sign(ledger), home))
        rejected("missing fixture passphrase", lambda: verify(archive, meta, signature, ledger, sign(ledger), home, None))
        rejected("wrong fixture passphrase", lambda: verify(archive, meta, signature, ledger, sign(ledger), home, "invalid-fixture"))
        rejected("missing ledger", lambda: verify(archive, meta, signature, None, b"", home))
        rejected("altered ledger", lambda: verify(archive, meta, signature, ledger + b" ", sign(ledger), home))
        rejected("stale ledger", lambda: verify(archive, meta, signature, stale, sign(stale), home))
        rejected("deleted owner", lambda: verify(archive, meta, signature, revoked, sign(revoked), home))
    for generation in (2, 1):
        began = time.monotonic()
        archive, meta, signature = [(work / f"owner-{generation}.{ext}").read_bytes() for ext in ("gpg", "json", "mac")]
        with database(f"restore-{generation}") as target, gpg_home() as home:
            assert sql(target, "SELECT count(*) FROM auth.users;") == "0"
            metadata, data = verify(archive, meta, signature, ledger, sign(ledger), home)
            if generation == 1:
                try:
                    import_owner(target, data)
                except subprocess.CalledProcessError:
                    assert sql(target, "SELECT count(*) FROM auth.users;") == "0"
                    assert all(not rows for rows in capture(target).values())
                    print("PASS missing original release rolls back the owner import", flush=True)
                else:
                    raise AssertionError("exercise restore accepted without the original release")
            assert install_exercise_release(target, entries, preflight=True) == (metadata["catalog_version"], metadata["catalog_sha256"])
            assert sql(target, "SELECT count(*) FROM auth.users;") == "0"
            import_owner(target, data)
            assert capture(target) == data
            assert sql(target, f"SELECT count(*) FROM auth.users WHERE id = '{OTHER}';") == "0"
            assert sql(target, claims("count(*) FROM public.review_event")) == "0"
            assert sql(target, claims("public.htn_account_access() IS NULL", OTHER, OTHER_SESSION)) == "t"
            sql(target, user_rows(OUTSIDER, OUTSIDER_SESSION))
            for invalid in metadata["invalid_revisions"]:
                sql(target, f"INSERT INTO htn_private.invalid_question_revision(revision_id, actor) "
                            f"VALUES ('{invalid}', '{OUTSIDER}');")
            pack = json.loads(sql(target, claims(f"public.htn_content_pack({metadata['catalog_version']})", session=NEW_SESSION)))
            assert pack["invalidQuestionRevisions"] == metadata["invalid_revisions"]
            assert sql(target, claims("public.htn_account_access()", OUTSIDER, OUTSIDER_SESSION)) == "owner"
            assert sql(target, claims("count(*) FROM public.review_event", OUTSIDER, OUTSIDER_SESSION)) == "0"
            assert sql(target, claims("count(*) FROM public.review_event", session=NEW_SESSION)) == str(generation)
            snapshot = json.loads(sql(target, claims("public.htn_sync_read(NULL,true)", session=NEW_SESSION)))
            assert snapshot["cursor"] == metadata["cursor"], snapshot
            retry = json.loads(sql(target, claims(push(exercise), session=NEW_SESSION)))
            assert retry["duplicates"] == [exercise["eventId"]] and capture(target) == data
            recovered_at = datetime.fromisoformat(metadata["commit_at"]).timestamp()
            assert 0 <= incident - recovered_at and metadata["generation"] == generation
            print(f"PASS generation={generation} reviews={generation} cursor={metadata['cursor']} "
                  f"ciphertext_bytes={len(archive)} local_rpo_s={incident - recovered_at:.3f} "
                  f"local_rto_s={time.monotonic() - began:.3f}", flush=True)
            if check_restored is not None:
                check_restored(work, target, metadata, data, later_cursor)


if __name__ == "__main__":
    (ROOT / "build").mkdir(exist_ok=True)
    with TemporaryDirectory(prefix="p09-backup-", dir=ROOT / "build") as path:
        drill(Path(path))
