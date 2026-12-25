#!/usr/bin/env python3
"""Run the product Worker over loopback against restored PostgreSQL fixtures."""

from argparse import ArgumentParser
from base64 import urlsafe_b64encode
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import signal
import subprocess
from tempfile import TemporaryDirectory
from threading import Thread
import time
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import ProxyHandler, Request, build_opener
from uuid import uuid4

from drill_p09_backup import (
    DEVICE, FIXTURE_ISSUER, MIGRATIONS, NEW_SESSION, OTHER, OTHER_DEVICE, OTHER_SESSION, OUTSIDER, OUTSIDER_SESSION, OWNER, ROOT,
    capture, claims, database, drill, encode, event, owner_rows, push, sql, sql_json, user_rows,
)

RETENTION_OWNER = "90000000-0000-4000-8000-000000000012"
RETENTION_SESSION = "90000000-0000-4000-8000-000000000013"


def fixture_bearer(owner, session):
    payload = urlsafe_b64encode(encode({"sub": owner, "session_id": session})).decode().rstrip("=")
    return "Bearer fixture." + payload + ".fixture"


FIXTURE_BEARER = fixture_bearer(OWNER, NEW_SESSION)
FIXTURE_PUBLISHABLE = "public-p09-loopback-fixture"
SYNC = "/api/v1/sync/"
HTTP = build_opener(ProxyHandler({}))


@contextmanager
def upstream(container, web=False, invalidated_revision=None, revoked_events=None, rotating=False):
    grants = {}
    sessions = {FIXTURE_BEARER: (OWNER, NEW_SESSION)}
    empty_snapshot_sent = False
    revoked_read_session = False
    if web:
        sessions[fixture_bearer(OTHER, OTHER_SESSION)] = (OTHER, OTHER_SESSION)
        sessions[fixture_bearer(OUTSIDER, OUTSIDER_SESSION)] = (OUTSIDER, OUTSIDER_SESSION)

    class Handler(BaseHTTPRequestHandler):
        def reply(self, result):
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(result)))
            self.end_headers()
            self.wfile.write(result)

        def do_POST(self):
            nonlocal empty_snapshot_sent, revoked_read_session
            if self.headers.get("apikey") != FIXTURE_PUBLISHABLE:
                self.send_error(401)
                return
            size = int(self.headers.get("Content-Length", 0))
            if not 0 < size <= (1_060_000 if web and self.path.endswith('/htn_content_v2_admin') else 131_072):
                self.send_error(400)
                return
            body = json.loads(self.rfile.read(size))
            if rotating and self.path == "/auth/v1/token?grant_type=refresh_token":
                grant = grants.pop(body.get("refresh_token"), None)
                if not grant:
                    self.send_error(401)
                    return
                grant["refresh_token"] = str(uuid4())
                grants[grant["refresh_token"]] = grant
                self.reply(encode(grant))
                return
            if web and self.path == "/auth/v1/token?grant_type=password":
                owner = {"p09@fixture.example.invalid": OWNER, "p09-other@fixture.example.invalid": OTHER,
                         "p09-content-admin@fixture.example.invalid": OUTSIDER,
                         "p09-retention@fixture.example.invalid": RETENTION_OWNER}.get(body.get("email"))
                if not owner or body.get("password") != "fixture-only":
                    self.send_error(401)
                    return
                session = sql(container, f"SELECT id FROM auth.sessions WHERE user_id = '{owner}' LIMIT 1;")
                if not session:
                    session = str(uuid4())
                    sql(container, f"INSERT INTO auth.sessions(id,user_id) VALUES ('{session}','{owner}');")
                bearer = fixture_bearer(owner, session)
                sessions[bearer] = (owner, session)
                grant = {"access_token": bearer.removeprefix("Bearer "), "user": {"id": owner}}
                if rotating:
                    grant["refresh_token"] = str(uuid4())
                    grants[grant["refresh_token"]] = grant
                self.reply(encode(grant))
                return
            rpc = self.path.removeprefix("/rest/v1/rpc/")
            identity = sessions.get(self.headers.get("Authorization"))
            if not identity:
                self.send_error(401)
                return
            owner, session = identity
            if web and self.path == "/auth/v1/logout?scope=local":
                sql(container, f"DELETE FROM auth.sessions WHERE id = '{session}' AND user_id = '{owner}';")
                self.send_response(204)
                self.end_headers()
                return
            if revoked_events == [] and rpc == "htn_sync_push" and owner == OWNER:
                revoked_events.extend(body["p_events"])
                sql(container, f"DELETE FROM auth.sessions WHERE id = '{session}' AND user_id = '{owner}';")
                print(f"iOS fixture revoked current session before Push of {len(revoked_events)} queued reviews", flush=True)
                self.send_error(403)
                return
            if revoked_events and empty_snapshot_sent and not revoked_read_session and rpc == "htn_sync_read" and owner == OWNER:
                sql(container, f"DELETE FROM auth.sessions WHERE id = '{session}' AND user_id = '{owner}';")
                revoked_read_session = True
            session_active = not web or sql(container, f"SELECT EXISTS(SELECT 1 FROM auth.sessions WHERE id = '{session}' AND user_id = '{owner}');") == "t"
            if not session_active and rpc != "htn_sync_read":
                self.send_error(401)
                return
            if web and rpc == "htn_content_v2_read":
                call = ("public.htn_content_v2_read((p->>'p_version')::int,p->>'p_kind',p->>'p_id') "
                        f"FROM (SELECT {sql_json(body)} AS p) args")
                self.reply((sql(container, claims(call, owner, session)) or "null").encode())
                return
            if web and rpc == "htn_content_pack":
                version = body.get("p_version") if isinstance(body, dict) else None
                assert version is None or type(version) is int
                argument = "" if version is None else str(version)
                self.reply((sql(container, claims(f"public.htn_content_pack({argument})", owner, session)) or "null").encode())
                return
            if web and rpc in ("htn_login_access", "htn_admin_check", "htn_content_owner"):
                # The local upstream models a verified AAL2 session for the content admin fixture.
                aal = "aal2" if owner == OUTSIDER else "aal1"
                result = sql(container, claims(f"to_jsonb(public.{rpc}())", owner, session, aal=aal))
                self.reply(result.encode())
                return
            if web and rpc in ("htn_content_admin", "htn_content_v2_admin", "htn_memory_invalidate_question"):
                if owner != OUTSIDER:
                    self.send_error(403)
                    return
                if rpc in ("htn_content_admin", "htn_content_v2_admin"):
                    call = f"public.{rpc}({sql_json(body['p_request'])})"
                    # Load the hosted write guard before assuming the ordinary fixture database roles.
                    result = sql(container, "LOAD 'safeupdate'; SET safeupdate.enabled = on; "
                                 "SET SESSION AUTHORIZATION postgres; " + claims(call, owner, session, aal="aal2"),
                                 role="supabase_admin")
                else:
                    call = f"public.htn_memory_invalidate_question({sql_json(body)}->>'p_revision')"
                    result = sql(container, claims(call, owner, session, aal="aal2"))
                self.reply(result.encode())
                return
            if rpc not in ("htn_sync_read", "htn_sync_push") and not (
                web and rpc in ("htn_memory_undo", "htn_memory_configure", "htn_course_exchange")
            ):
                self.send_error(404)
                return
            if revoked_events and rpc == "htn_sync_read" and owner == OWNER and not empty_snapshot_sent:
                if body.get("p_snapshot"):
                    empty_snapshot_sent = True
                    self.reply(encode({"schemaVersion": 1, "changes": [], "cursor": None}))
                    print("iOS fixture returned HTTP 200 with an empty snapshot", flush=True)
                    return
                if body.get("p_cursor"):
                    self.reply(encode({"code": "CURSOR_EXPIRED"}))
                    return
            value = sql_json(body)
            if rpc == "htn_sync_read":
                call = "public.htn_sync_read((p->>'p_cursor')::uuid, (p->>'p_snapshot')::boolean, coalesce((p->>'p_retained')::boolean,false))"
            elif rpc == "htn_memory_undo":
                call = "public.htn_memory_undo((p->>'p_event_id')::uuid)"
            elif rpc == "htn_course_exchange":
                call = "public.htn_course_exchange((p->>'p_cursor')::bigint, p->'p_changes')"
            elif rpc == "htn_memory_configure":
                call = "public.htn_memory_configure((p->>'p_id')::uuid, (p->>'p_retention')::numeric)"
            else:
                call = "public.htn_sync_push((p->>'p_device_id')::uuid, (p->>'p_batch_id')::uuid, p->'p_events')"
            statement = claims(f"{call} FROM (SELECT {value} AS p) AS args", owner, session)
            if not session_active:
                response = subprocess.run(
                    ["docker", "exec", "-i", container, "psql", "-qXAt", "-v", "ON_ERROR_STOP=1",
                     "-v", "VERBOSITY=verbose", "-U", "postgres"],
                    input=statement, capture_output=True, text=True, timeout=8,
                )
                assert response.returncode == 3 and "42501: Account inaccessible" in response.stderr, response.stderr
                print("PASS revoked session read rejected by SQLSTATE 42501; fixture forwards HTTP 403", flush=True)
                self.send_error(403)
                return
            result = sql(container, statement).encode()
            if revoked_events == [] and rpc == "htn_sync_read" and not json.loads(result)["changes"]:
                print("iOS fresh account received an empty Pull", flush=True)
            if invalidated_revision and rpc == "htn_sync_push" and any(
                item.get("questionRevisionId") == invalidated_revision for item in body["p_events"]
            ):
                call = f"public.htn_memory_invalidate_question('{invalidated_revision}')"
                marker = sql(container, claims(call, OUTSIDER, OUTSIDER_SESSION, aal="aal2"))
                print(f"iOS fixture invalidation after Push: {marker}", flush=True)
            self.reply(result)

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        thread = Thread(target=server.serve_forever)
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}"
        finally:
            server.shutdown()
            thread.join()


@contextmanager
def worker(work, upstream_url, generation, port=0):
    folder = work / f"worker-{generation}"
    folder.mkdir()
    config = folder / "wrangler.json"
    config.write_bytes(encode({
        "name": "htn-p09-restore-fixture", "main": str(ROOT / "apps/api/src/index.ts"),
        "compatibility_date": "2026-11-25", "workers_dev": False, "preview_urls": False,
        "ratelimits": [{"name": "LOGIN_RATE_LIMIT", "namespace_id": "190903",
                        "simple": {"limit": 60, "period": 60}}],
        "vars": {"APP_ENV": "local", "PILOT_DAU_LIMIT": 15, "SUPABASE_URL": upstream_url,
                 "SUPABASE_PUBLISHABLE_KEY": FIXTURE_PUBLISHABLE},
    }))
    log = ROOT / "build" / f"p09-worker-{generation}.log" if port else ROOT / "build" / f"p09-restore-worker-{generation}.log"
    # Keep real account bindings and dotenv files out of this local session.
    env = {"PATH": os.environ["PATH"], "WRANGLER_SEND_METRICS": "false",
           "CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV": "false", "CI": "true", "NO_COLOR": "1"}
    wrangler = ROOT / "apps/api/node_modules/.bin/wrangler"
    with log.open("w") as output:
        process = subprocess.Popen([str(wrangler), "dev", "--local", "--config", str(config),
                                    "--ip", "127.0.0.1", "--port", str(port), "--inspector-port", "0",
                                    "--show-interactive-dev-session=false"], cwd=folder, env=env,
                                   stdin=subprocess.DEVNULL, stdout=output, stderr=subprocess.STDOUT,
                                   start_new_session=True)
        try:
            deadline = time.monotonic() + 30
            while process.poll() is None and time.monotonic() < deadline:
                match = re.search(r"Ready on (http://127\.0\.0\.1:\d+)", log.read_text())
                if match:
                    break
                time.sleep(0.1)
            else:
                raise RuntimeError(f"Worker did not start. See {log}")
            url = match[1]
            if port:
                assert url == f"http://127.0.0.1:{port}", url
            assert request(url, "/health") == {"status": "ok"}
            yield url
        finally:
            if process.poll() is None:
                os.killpg(process.pid, signal.SIGTERM)
                try:
                    process.wait(timeout=8)
                except subprocess.TimeoutExpired:
                    os.killpg(process.pid, signal.SIGKILL)
                    process.wait(timeout=5)


def request(url, path, body=None):
    content = encode(body) if body is not None else None
    headers = {"Authorization": FIXTURE_BEARER, "Content-Type": "application/json"}
    with HTTP.open(Request(url + path, data=content, headers=headers), timeout=10) as response:
        assert response.status == 200
        if path.startswith(SYNC):
            assert response.headers["Cache-Control"] == "no-store"
        return json.load(response)


def check_restored(work, container, metadata, data, later_cursor):
    generation = metadata["generation"]
    journal = data["review_journal"]
    tail = metadata["cursor"]
    changes = [{"changeId": row["change_id"], "cursor": row["cursor"], "change": row["change"],
                "previousCursor": journal[index - 1]["cursor"] if index else None} for index, row in enumerate(journal)]
    with upstream(container) as upstream_url, worker(work, upstream_url, generation) as url:
        assert request(url, SYNC + "pull") == {
            "schemaVersion": 1, "fromCursor": None, "changes": changes, "nextCursor": tail, "hasMore": False,
        }
        print(f"HTTP PASS generation={generation} full pull cursor={tail} reviews={len(data['review_event'])}", flush=True)
        first_cursor = changes[0]["cursor"]
        assert request(url, SYNC + "pull?" + urlencode({"cursor": first_cursor})) == {
            "schemaVersion": 1, "fromCursor": first_cursor, "changes": changes[1:], "nextCursor": tail, "hasMore": False,
        }
        print(f"HTTP PASS generation={generation} resume from saved cursor", flush=True)
        try:
            request(url, SYNC + "pull?" + urlencode({"cursor": later_cursor}))
        except HTTPError as response:
            with response:
                assert response.code == 400 and json.load(response) == {"code": "INVALID_CURSOR"}
                assert response.headers["Cache-Control"] == "no-store"
        else:
            raise AssertionError("restored database accepted a cursor newer than the recovered generation")
        assert capture(container) == data
        print(f"HTTP PASS generation={generation} rejects later cursor without changing restored rows", flush=True)
        reviews = data["review_event"]
        payload = {"deviceId": DEVICE, "batchId": str(uuid4()), "events": [row["body"] for row in reviews]}
        assert request(url, SYNC + "push", payload) == {
            "accepted": [], "duplicates": [row["id"] for row in reviews], "rejected": [],
        }
        assert capture(container) == data
        assert request(url, SYNC + "pull?" + urlencode({"cursor": tail})) == {
            "schemaVersion": 1, "fromCursor": tail, "changes": [], "nextCursor": tail, "hasMore": False,
        }
        print(f"HTTP PASS generation={generation} retry duplicates={len(reviews)}, rows and cursor unchanged", flush=True)

        pending = event(generation + 1)
        batch = {"deviceId": DEVICE, "batchId": str(uuid4()), "events": [pending]}
        assert request(url, SYNC + "push", batch) == {"accepted": [pending["eventId"]], "duplicates": [], "rejected": []}
        committed = capture(container)
        assert len(committed["review_event"]) == len(reviews) + 1
        assert len(committed["review_journal"]) == len(journal) + 1
        assert request(url, SYNC + "push", batch) == {"accepted": [], "duplicates": [pending["eventId"]], "rejected": []}
        assert capture(container) == committed
        appended = request(url, SYNC + "pull?" + urlencode({"cursor": tail}))
        assert appended["fromCursor"] == tail and appended["hasMore"] is False
        assert len(appended["changes"]) == 1 and appended["changes"][0]["change"]["event"] == pending
        assert appended["nextCursor"] == committed["review_journal"][-1]["cursor"]
        print(f"HTTP PASS generation={generation} new push plus exact retry commits once and advances one cursor", flush=True)


def check_legacy(work):
    recovery = next(path for path in MIGRATIONS if path.name.endswith("_review_recovery.sql"))
    with database("legacy", [path for path in MIGRATIONS if path < recovery]) as container:
        sql(container, user_rows(OWNER, NEW_SESSION))
        old, pending = event(1), event(2)
        assert json.loads(sql(container, claims(push(old), session=NEW_SESSION)))["accepted"] == [old["eventId"]]
        before = capture(container)
        tail = before["review_journal"][0]["cursor"]
        signature = "public.htn_sync_read(uuid, boolean, boolean)"
        sql(container, f"CREATE FUNCTION {signature} RETURNS jsonb LANGUAGE SQL AS $$ SELECT '{{}}'::jsonb $$;")
        migration = f"BEGIN;\n{recovery.read_text()}\nCOMMIT;"
        failed = subprocess.run(["docker", "exec", "-i", container, "psql", "-qXAt", "-v", "ON_ERROR_STOP=1",
                                 "-U", "postgres", "-d", "postgres"], input=migration, capture_output=True, text=True, timeout=20)
        assert failed.returncode == 3 and 'function "htn_sync_read" already exists' in failed.stderr, failed.stderr
        assert sql(container, "SELECT NOT EXISTS (SELECT 1 FROM pg_constraint "
                              "WHERE conname = 'review_event_supported_clock');") == "t"
        assert capture(container) == before
        print(f"PASS E12-01 migration failure exit={failed.returncode} rolls back DDL and preserves owner data and cursor")
        sql(container, f"DROP FUNCTION {signature};")
        for path in MIGRATIONS:
            if path >= recovery:
                sql(container, f"BEGIN;\n{path.read_text()}\nCOMMIT;")
        sql(container, f"INSERT INTO htn_private.auth_config (issuer) VALUES ('{FIXTURE_ISSUER}');")
        assert capture(container) == before

        with upstream(container) as upstream_url, worker(work, upstream_url, "legacy") as url:
            pull = request(url, SYNC + "pull")
            assert pull["nextCursor"] == tail
            assert len(pull["changes"]) == 1 and pull["changes"][0]["change"]["event"] == old
            print("PASS E12-01 current Worker reads the pre-migration event v1 and cursor")
            unknown = {**pending, "schemaVersion": 99}
            payload = {"deviceId": DEVICE, "batchId": str(uuid4()), "events": [unknown]}
            assert request(url, SYNC + "push", payload) == {
                "accepted": [], "duplicates": [], "rejected": [
                    {"eventId": pending["eventId"], "code": "UNSUPPORTED_VERSION"}
                ],
            }
            assert capture(container) == before
            print("PASS E12-01 Worker rejects schemaVersion 99 without changing events or cursor")
            payload = {**payload, "batchId": str(uuid4()), "events": [pending]}
            assert request(url, SYNC + "push", payload)["accepted"] == [pending["eventId"]]
            assert request(url, SYNC + "push", payload)["duplicates"] == [pending["eventId"]]
            page = request(url, SYNC + "pull?" + urlencode({"cursor": tail}))
            assert page["fromCursor"] == tail and len(page["changes"]) == 1
            assert page["changes"][0]["change"]["event"] == pending
            assert page["changes"][0]["change"]["deviceId"] == DEVICE
            assert [row["body"] for row in capture(container)["review_event"]] == [old, pending]
            print("PASS E12-01 old outbox payload keeps event ID, contentVersion, owner and device across Push/retry")


def check_web(work, peers=False, ios=False, revoked=False, retention=False, recall_modes=False, undo=False, offline_exercise=False):
    with database("web") as container:
        sql(container, "GRANT DELETE ON auth.sessions TO postgres;", role="supabase_admin")
        sql(container, owner_rows(NEW_SESSION) + user_rows(OTHER, OTHER_SESSION))
        if not ios:
            sql(container, user_rows(RETENTION_OWNER, RETENTION_SESSION))
        sql(container, user_rows(OUTSIDER, OUTSIDER_SESSION) +
            f"UPDATE htn_private.account_access SET is_admin = true WHERE user_id = '{OUTSIDER}';")
        entries = json.loads((ROOT / "packages/content/fixtures/p06-exercises.json").read_text())
        if offline_exercise:
            example = entries[0]
            entries = [{**example, "relatedIds": [], "questions": [example["questions"][0]]}]
        elif recall_modes:
            example = entries[0]
            entries = [{**example, "id": "p09-ios-recall", "relatedIds": [],
                        "senses": [{**example["senses"][0], "id": "p09-ios-recall-sense", "unitId": "p09-ios-recall"}],
                        "questions": [
                            {"id": "ios-recall-review", "unitId": "p09-ios-recall", "kind": "jp-vn",
                             "prompt": "架空猫 nghĩa là gì?", "answers": ["meo"], "explanation": "Dữ liệu giả.",
                             "hints": ["Nghĩ về một con vật.", "Đáp án là meo."]},
                            {"id": "ios-recall-listen", "unitId": "p09-ios-recall", "kind": "listening",
                             "prompt": "Nghe từ giả.", "answers": ["meo"], "explanation": "Dữ liệu giả.",
                             "hints": ["Nghe thử.", "Đáp án là meo."], "audio": "かくうねこ",
                             "choices": ["meo", "chim"]},
                        ]}]
        elif ios and not (retention or undo):
            example = entries[0]
            entries = []
            for name, text, answer in (("bad", "架空猫", "sai rubric"), ("control", "架空鳥", "chim")):
                key = f"p09-ios-{name}"
                entries.append({**example, "id": key, "text": text, "relatedIds": [],
                                "senses": [{**example["senses"][0], "id": f"{key}-sense", "unitId": key}],
                                "questions": [{"id": key, "unitId": key, "kind": "jp-vn", "prompt": f"Cau gia {name}",
                                               "answers": [answer], "explanation": "Du lieu gia",
                                               "hints": ["Goi y mot", "Goi y hai"]}]})
        version = int(sql(container, f"SELECT htn_private.build_content_release({sql_json(entries)});"))
        sql(container, f"UPDATE htn_private.content_state SET active = {version}, generation = 1;")
        revision = f"p06-{version}-p09-ios-bad" if ios and not (revoked or retention or recall_modes or undo or offline_exercise) else None
        denied = [] if revoked else None
        with upstream(container, web=True, invalidated_revision=revision, revoked_events=denied, rotating=offline_exercise) as upstream_url, worker(work, upstream_url, "ios" if ios else "web", port=8787) as url:
            if ios:
                if offline_exercise:
                    test = "HTNUITests/OfflineUITests/testOfflineExerciseSyncsExactlyOnceAfterRelaunch"
                    env = {**os.environ, "HTN_IOS_TEST_ONLY": test}
                    subprocess.run(["bash", "scripts/verify_ios_ui.sh"], cwd=ROOT, env=env, check=True, timeout=300)
                    state = capture(container)
                    assert len(state["review_event"]) == 1
                    assert len(state["review_journal"]) == 1
                    log = (ROOT / "build/p09-worker-ios.log").read_text()
                    assert log.count("GET /api/v1/sync/pull 200") >= 3, "expected successful manual Pull after automatic refresh"
                    assert log.count("POST /api/v1/sync/push 200") == 1, "expected exactly one successful Push"
                    print("PASS login, refresh and manual resync keep one stored review, one journal entry and one Push")
                    return
                if recall_modes or undo:
                    test_name = "testOrderedUndoAfterRelaunch" if undo else "testAssistedAndPassiveRecall"
                    env = {**os.environ, "HTN_IOS_TEST_ONLY": "HTNUITests/OfflineUITests/" + test_name}
                    subprocess.run(["bash", "scripts/verify_ios_ui.sh"], cwd=ROOT, env=env, check=True, timeout=240)
                    return
                if retention:
                    for index, day in enumerate((1, 2, 5), start=1):
                        item = {**event(index), "occurredAt": f"2026-01-{day:02d}T12:00:00Z",
                                "schedulerConfigId": "00000000-0000-4000-8000-000000000006",
                                "contentVersion": 2, "mode": "recall", "responseTimeMs": 250}
                        assert request(url, SYNC + "push", {"batchId": str(uuid4()), "deviceId": DEVICE,
                                                           "events": [item]})["accepted"] == [item["eventId"]]
                    test_name = "testRetentionPreviewMatchesWebAfterRelaunch"
                    env = {**os.environ, "HTN_IOS_TEST_ONLY": "HTNUITests/OfflineUITests/" + test_name}
                    subprocess.run(["bash", "scripts/verify_ios_ui.sh"], cwd=ROOT, env=env, check=True, timeout=240)
                    memory = request(url, SYNC + "memory")
                    assert memory["config"]["retention"] == 0.97
                    assert memory["units"][0]["card"]["dueMs"] == 1768824000000
                    assert memory["units"][0]["card"]["reps"] == 4
                    print("PASS Worker final retention=0.97, dueMs=1768824000000, reps=4")
                    return
                test_name = "testRevokedSessionKeepsPendingReviewsAfterRelaunch" if revoked else "testInvalidatedExamScoreAfterSync"
                env = {**os.environ, "HTN_IOS_TEST_ONLY": "HTNUITests/OfflineUITests/" + test_name}
                subprocess.run(["bash", "scripts/verify_ios_ui.sh"], cwd=ROOT, env=env, check=True, timeout=240)
                state = capture(container)
                if revoked:
                    assert len(denied) == len(state["review_event"]) == 2
                    assert {row["id"]: row["body"] for row in state["review_event"]} == {
                        event["eventId"]: event for event in denied
                    }
                    print("PASS iOS reauthenticated and committed the exact two denied reviews once")
                    return
                events = {row["body"]["memoryUnitId"]: row["body"] for row in state["review_event"]}
                assert len(state["review_event"]) == 2
                assert events["p09-ios-bad"]["outcome"] == "incorrect"
                assert events["p09-ios-control"]["outcome"] == "correct_independent"
                markers = state["review_invalidation"]
                assert len(markers) == 1 and markers[0]["target_event_id"] == events["p09-ios-bad"]["eventId"]
                assert markers[0]["reason"] == "content_error"
                print("PASS iOS fixture retains both original events and exactly one content_error marker")
                return
            if not peers:
                # Seed the account-switch journal without granting the second user pack access.
                item = event(1, OTHER)
                result = sql(container, claims(push(item, OTHER_DEVICE), OTHER, OTHER_SESSION))
                assert json.loads(result)["accepted"] == [item["eventId"]]
            env = {**os.environ, "HTN_P09_WEB_DB": container, "HTN_P09_WEB_OWNER": OWNER,
                   "HTN_P09_WEB_OTHER": OTHER, "HTN_P09_WEB_TOKEN": FIXTURE_BEARER.removeprefix("Bearer "),
                   "HTN_P09_RETENTION_OWNER": RETENTION_OWNER,
                   "HTN_P09_CONTENT_ADMIN": fixture_bearer(OUTSIDER, OUTSIDER_SESSION)}
            subprocess.run(["pnpm", "--filter", "@htn/web", "test:e2e",
                            "--grep" if peers else "--grep-invert", "E12-04"],
                           cwd=ROOT, env=env, check=True, timeout=450)


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--web", action="store_true", help="run the browser workflow")
    mode.add_argument("--ios", action="store_true", help="run the iPhone Simulator exam workflow")
    mode.add_argument("--ios-revoked", action="store_true", help="run the iPhone Simulator session revocation workflow")
    mode.add_argument("--ios-retention", action="store_true", help="run the iPhone Simulator retention workflow")
    mode.add_argument("--ios-recall-modes", action="store_true", help="run the iPhone Simulator assisted and passive recall workflow")
    mode.add_argument("--ios-undo", action="store_true", help="run the iPhone Simulator ordered Undo workflow")
    mode.add_argument("--ios-offline-exercise", action="store_true", help="run the iPhone Simulator offline exercise workflow")
    mode.add_argument("--legacy", action="store_true", help="run the pre-migration sync workflow")
    args = parser.parse_args()
    (ROOT / "build").mkdir(exist_ok=True)
    with TemporaryDirectory(prefix="p09-restore-http-", dir=ROOT / "build") as path:
        if args.web or args.ios or args.ios_revoked or args.ios_retention or args.ios_recall_modes or args.ios_undo or args.ios_offline_exercise:
            if args.web:
                # Concurrent clients need a fresh owner journal before the pagination suite.
                (Path(path) / "peers").mkdir()
                check_web(Path(path) / "peers", peers=True)
            check_web(Path(path), ios=not args.web, revoked=args.ios_revoked,
                      retention=args.ios_retention, recall_modes=args.ios_recall_modes, undo=args.ios_undo,
                      offline_exercise=args.ios_offline_exercise)
        elif args.legacy:
            check_legacy(Path(path))
        else:
            drill(Path(path), check_restored=check_restored)
