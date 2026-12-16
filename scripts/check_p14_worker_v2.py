#!/usr/bin/env python3
"""Exercise CMS v2 and E08 against the local Worker and migrated fixture PostgreSQL."""

from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from threading import Thread

from check_p09_restore_http import worker
from check_p14_worker_manifest import install_exercise_release
from drill_p09_backup import (NEW_SESSION, OUTSIDER, OUTSIDER_SESSION, OWNER, ROOT, claims, database,
                             sql, sql_json, user_rows)


@contextmanager
def bridge(container):
    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            size = int(self.headers.get('Content-Length', '0'))
            if not 0 < size < 1_060_000:
                self.send_error(400)
                return
            data = json.loads(self.rfile.read(size))
            rpc = self.path.removeprefix('/rest/v1/rpc/')
            query = sql_json(data)
            identity = {'Bearer fixture-admin': (OUTSIDER, OUTSIDER_SESSION, 'aal2'),
                        'Bearer fixture-aal1': (OUTSIDER, OUTSIDER_SESSION, 'aal1'),
                        'Bearer fixture-owner': (OWNER, NEW_SESSION, 'aal2')}.get(self.headers.get('Authorization'))
            if not identity:
                self.send_error(401)
                return
            owner, session, aal = identity
            if rpc == 'htn_content_owner':
                value = sql(container, claims('to_jsonb(public.htn_content_owner())', *identity))
            elif rpc == 'htn_content_v2_read':
                read = ("public.htn_content_v2_read((p->>'p_version')::int, p->>'p_kind', p->>'p_id') "
                        f"FROM (SELECT {query} AS p) a")
                value = sql(container, claims(read, *identity))
            elif rpc == 'htn_content_pack':
                version = data.get('p_version')
                assert version is None or type(version) is int
                value = sql(container, claims(f"public.htn_content_pack({version if version else ''})", *identity))
            elif rpc == 'htn_content_v2_admin':
                statement = claims(f"public.htn_content_v2_admin({sql_json(data['p_request'])})", owner, session, aal)
                output = subprocess.run(['docker', 'exec', '-i', container, 'psql', '-qXAt', '-v', 'ON_ERROR_STOP=1',
                                         '-v', 'VERBOSITY=verbose', '-U', 'supabase_admin', '-d', 'postgres'],
                                        input="LOAD 'safeupdate'; SET safeupdate.enabled = on; SET SESSION AUTHORIZATION postgres; " + statement,
                                        text=True, capture_output=True, timeout=15)
                if output.returncode:
                    if '42501: Admin inaccessible' not in output.stderr:
                        raise RuntimeError(output.stderr)
                    self.send_error(403)
                    return
                value = output.stdout.strip()
            else:
                self.send_error(404)
                return
            body = (value or 'null').encode()
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    with ThreadingHTTPServer(('127.0.0.1', 0), Handler) as server:
        thread = Thread(target=server.serve_forever)
        thread.start()
        try:
            yield f'http://127.0.0.1:{server.server_port}'
        finally:
            server.shutdown()
            thread.join()


def snapshot(container):
    return sql(container, "SELECT jsonb_build_array((SELECT count(*) FROM public.content_release),"
               " (SELECT count(*) FROM public.review_event), (SELECT count(*) FROM public.review_journal),"
               " (SELECT to_jsonb(s) FROM htn_private.content_state s));")


def run():
    with TemporaryDirectory(prefix='p14-worker-v2-') as tmp, database('p14-v2') as container:
        sql(container, user_rows(OUTSIDER, OUTSIDER_SESSION) + user_rows(OWNER, NEW_SESSION) +
            f"UPDATE htn_private.account_access SET is_admin = true, is_owner = true WHERE user_id = '{OUTSIDER}';")
        fixture = json.loads((ROOT / 'packages/content/fixtures/release-1.json').read_text())
        version, _ = install_exercise_release(container, [row for row in fixture if row['visibility'] == 'public'])
        sql(container, f'UPDATE htn_private.content_state SET active = {version}, generation = 1 WHERE singleton IS TRUE;')
        before = snapshot(container)
        with bridge(container) as upstream, worker(Path(tmp), upstream, Path(tmp).name) as origin:
            subprocess.run(['node', 'e2e/p14-worker-v2.browser.mjs', origin], cwd=ROOT / 'apps/web', check=True, timeout=90)
        assert snapshot(container) == before
        corrections = sql(container, 'SELECT count(*) FROM htn_private.content_v2_correction;')
        assert corrections == '1'
        print('PASS: v1 SQL pointer, release/event/journal counts unchanged; one auditable fixture correction.')
    print('CLEAN: isolated Worker, Vite, Chromium and PostgreSQL stopped.')


if __name__ == '__main__':
    run()
