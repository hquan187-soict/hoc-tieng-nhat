"""P15 local PostgREST subset derived from check_p09_restore_http at c01e781.
Preserve its synthetic login, revocation and invalidation scenarios. Authorize
both owner lookup and pack read with the caller's session and actual SQL.
"""
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import subprocess
from threading import Thread
from urllib.error import HTTPError
from urllib.request import Request
from uuid import uuid4

from check_p09_restore_http import (
    FIXTURE_BEARER, FIXTURE_PUBLISHABLE, HTTP, RETENTION_OWNER, fixture_bearer,
)
from drill_p09_backup import (
    OWNER, NEW_SESSION, OTHER, OTHER_SESSION, OUTSIDER, OUTSIDER_SESSION,
    claims, encode, sql, sql_json,
)


def check_policy(url, version):
    for path in ("/content", f"/content/{version}"):
        for label, bearer, expected in [
            ("guest", None, 401), ("other", fixture_bearer(OTHER, OTHER_SESSION), 403),
            ("admin", fixture_bearer(OUTSIDER, OUTSIDER_SESSION), 403), ("owner", FIXTURE_BEARER, 200),
        ]:
            headers = {"Authorization": bearer} if bearer else {}
            try:
                with HTTP.open(Request(url + "/api/v1" + path, headers=headers), timeout=10) as response:
                    status = response.status
                    assert json.load(response)["version"] == version
            except HTTPError as error:
                status = error.code
                error.close()
            print(path, label, status, flush=True)
            assert status == expected


@contextmanager
def upstream(container, invalidated_revision=None, revoked_events=None):
    sessions = {FIXTURE_BEARER: (OWNER, NEW_SESSION)}
    empty_snapshot_sent = False
    revoked_read_session = False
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
            if not 0 < size <= 131_072:
                self.send_error(400)
                return
            body = json.loads(self.rfile.read(size))
            if self.path == "/auth/v1/token?grant_type=password":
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
                self.reply(encode({"access_token": bearer.removeprefix("Bearer "), "user": {"id": owner}}))
                return
            rpc = self.path.removeprefix("/rest/v1/rpc/")
            identity = sessions.get(self.headers.get("Authorization"))
            if not identity:
                self.send_error(401)
                return
            owner, session = identity
            if self.path == "/auth/v1/logout?scope=local":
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
            session_active = sql(container, f"SELECT EXISTS(SELECT 1 FROM auth.sessions WHERE id = '{session}' AND user_id = '{owner}');") == "t"
            if not session_active and rpc != "htn_sync_read":
                self.send_error(401)
                return
            if rpc == "htn_content_pack":
                version = body.get("p_version")
                if version is not None and type(version) is not int:
                    return self.send_error(400)
                argument = "" if version is None else version
                result = sql(container, claims(f"public.htn_content_pack({argument})", owner, session))
                return self.reply(result.encode())
            if rpc in ("htn_account_access", "htn_admin_check", "htn_content_owner"):
                # The local upstream models a verified AAL2 session for the content admin fixture.
                aal = "aal2" if owner == OUTSIDER else "aal1"
                result = sql(container, claims(f"to_jsonb(public.{rpc}())", owner, session, aal=aal))
                self.reply(result.encode())
                return
            if rpc in ("htn_content_admin", "htn_memory_invalidate_question"):
                if owner != OUTSIDER:
                    self.send_error(403)
                    return
                if rpc == "htn_content_admin":
                    call = f"public.htn_content_admin({sql_json(body['p_request'])})"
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
                rpc in ("htn_memory_undo", "htn_memory_configure")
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
