"""Serve an isolated build of the web app and a pinned RAM-only sample projection."""
import json
import mimetypes
import os
from pathlib import Path
import secrets
import subprocess
import sys
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from tempfile import TemporaryDirectory
from threading import Thread
from urllib.error import HTTPError
from urllib.request import Request

from check_p09_restore_http import FIXTURE_BEARER, HTTP, fixture_bearer, worker
from check_p15_owner import wait_for_port
from drill_p09_backup import (ROOT, NEW_SESSION, OTHER, OTHER_SESSION, capture, database,
                              owner_rows, sql, sql_json, user_rows)
from p15.owner_rpc import upstream
from p14_lookup import kanji_projection, lookup

WEB = ROOT / 'apps/web'
DATA = ROOT / 'build/p14-m2-42ab685/app90-r1'
SITE = 'http://127.0.0.1:5173'
PATH = '/__local/owner90'


def samples():
    raw = (DATA / 'candidate.json').read_bytes()
    manifest = (DATA / 'manifest.json').read_bytes()
    if sha256(manifest).hexdigest() != '74a20c2132aa7bd7639619017986aee21c743dd60b3b85dea2af9810f6a8603b':
        raise ValueError('Wrong preview manifest')
    pin = json.loads(manifest)
    if sha256(raw).hexdigest() != pin['current']:
        raise ValueError('Wrong preview snapshot')
    fields = ('id', 'level', 'kind', 'text', 'reading', 'meaningVi', 'source', 'levelSource')
    rows = [{key: r[key] for key in fields} for r in json.loads(raw)]
    for row in rows:
        if row['id'] == pin['id']:
            row['overlay'] = pin['overlay']
    return json.dumps(rows, ensure_ascii=False).encode()


def run(mode, expanded=False, trial=False):
    runner = 'local-preview/owner90.mjs'
    endpoint = PATH
    routes = ('/', '/ca-nhan', '/tra-cuu-mau')
    if trial:
        from p14_n5_trial import bundle
        # Preserve the two original editions on checkouts without the local shortlist.
        shortlist = DATA.parent / 'owner-gap-503de1c/meaning.tsv'
        payload = bundle(DATA.parent if shortlist.exists() else None)
        runner = 'local-preview/n5-trial.mjs'
        endpoint = '/__local/n5-practice'
        routes = ('/luyen-thu-n5',)
        print('Private N5 trial', sha256(payload).hexdigest())
    else:
        payload = samples()
    if expanded:
        rows = lookup(DATA.parent / 'preview01', json.loads(payload))
        payload = json.dumps(kanji_projection(rows, DATA.parent), ensure_ascii=False).encode()
        if sha256(payload).hexdigest() != '742333433e6f9bff14ac7d4a183a9de3f49b6cb8604e9ebf82dc25b1942809dd':
            raise ValueError('Unexpected local reading projection')
        print('Read-only lookup', len(rows), sha256(payload).hexdigest())
    for port in (5173, 8787):
        wait_for_port(port)
    with TemporaryDirectory(prefix='owner90-') as temp:
        work = Path(temp)
        dist = work / 'site'
        # Outside the served directory. Used only by the isolated browser smoke test.
        expected_path = work / 'expected.json'
        if expanded:
            expected_path.write_bytes(payload)
        env = {'PATH': os.environ['PATH'], 'CI': 'true'}
        if trial:
            env['VITE_TRIAL_PIN'] = sha256(payload).hexdigest()
        subprocess.run(['node', runner, '--build', str(dist)],
                       cwd=WEB, env=env, check=True, timeout=90)
        files = {'/' + f.relative_to(dist).as_posix(): f for f in (dist / 'assets').rglob('*') if f.is_file()}
        for route in routes:
            files[route] = dist / 'index.html'
        # Per-run browser isolation, in addition to the Worker owner check.
        cookie = 'preview=' + secrets.token_hex(32)
        with database('owner90') as db:
            print('Temporary database', db)
            # Same disposable Auth setup as scripts/p15/branches.py for local logout.
            sql(db, "GRANT DELETE ON auth.sessions TO postgres;", role="supabase_admin")
            sql(db, owner_rows(NEW_SESSION) + user_rows(OTHER, OTHER_SESSION))
            entries = [r for r in json.loads((ROOT / 'packages/content/fixtures/release-1.json').read_text())
                       if r['visibility'] == 'public']
            v = int(sql(db, f'SELECT htn_private.build_content_release({sql_json(entries)});'))
            sql(db, f'UPDATE htn_private.content_state SET active={v},generation=1 WHERE singleton IS TRUE;')
            before = capture(db)
            with upstream(db) as rpc, worker(work, rpc, work.name, port=8787) as url:
                print('Temporary RPC', rpc, 'Worker', url)

                class Handler(BaseHTTPRequestHandler):
                    def log_message(self, *args):
                        pass

                    def send(self, status, body=b'', content_type='application/json'):
                        self.send_response(status)
                        self.send_header('Content-Type', content_type)
                        self.send_header('Content-Length', str(len(body)))
                        self.send_header('Cache-Control', 'no-store')
                        self.send_header('X-Content-Type-Options', 'nosniff')
                        self.send_header('Content-Security-Policy', "frame-ancestors 'none'; connect-src 'self' http://127.0.0.1:8787")
                        self.end_headers()
                        self.wfile.write(body)

                    def do_GET(self):
                        if self.headers.get('Host') != '127.0.0.1:5173':
                            return self.send(404)
                        if self.path in files:
                            f = files[self.path]
                            return self.send(200, f.read_bytes(), mimetypes.guess_type(f.name)[0] or 'application/octet-stream')
                        if self.path != endpoint:
                            return self.send(404)
                        if self.headers.get('Cookie') != cookie:
                            return self.send(401)
                        headers = {}
                        bearer = self.headers.get('Authorization')
                        if bearer:
                            headers['Authorization'] = bearer
                        try:
                            with HTTP.open(Request(f'{url}/api/v1/content/{v}', headers=headers), timeout=10) as resp:
                                if resp.status != 200 or json.load(resp).get('version') != v or bearer != FIXTURE_BEARER:
                                    return self.send(403)
                        except HTTPError as error:
                            error.close()
                            return self.send(error.code if error.code in (401, 403) else 503)
                        except (OSError, ValueError, AttributeError):
                            return self.send(503)
                        self.send(200, payload)

                with ThreadingHTTPServer(('127.0.0.1', 5173), Handler) as http:
                    thread = Thread(target=http.serve_forever)
                    thread.start()
                    try:
                        for role, auth, expected in [('guest', None, 401), ('other', fixture_bearer(OTHER, OTHER_SESSION), 403)]:
                            headers = {'Cookie': cookie}
                            if auth:
                                headers['Authorization'] = auth
                            try:
                                with HTTP.open(Request(SITE + endpoint, headers=headers), timeout=15):
                                    raise AssertionError(role)
                            except HTTPError as error:
                                with error:
                                    assert error.code == expected and not error.read()
                                print(role, expected, 'empty')
                        subprocess.run(['node', runner, mode, *([str(expected_path)] if expanded else [])], input=cookie.encode(),
                                       cwd=WEB, check=True, timeout=120 if mode == '--smoke' else None)
                        if mode == '--smoke':
                            assert sql(db, f"SELECT count(*) FROM auth.sessions WHERE id='{NEW_SESSION}';") == '0'
                            print('Synthetic session removed')
                        assert capture(db) == before
                        print('Owner DB unchanged:', len(before), 'tables')
                    finally:
                        http.shutdown()
                        thread.join()
    print('Temporary services closed')


if __name__ == '__main__':
    args = sys.argv[1:]
    if not __debug__ or not args or args[0] not in ('--smoke', '--open') or args[1:] not in ([], ['--lookup'], ['--trial']):
        raise SystemExit('python3 -Bu scripts/p14_owner_preview.py (--smoke | --open) [--lookup | --trial]')
    run(args[0], '--lookup' in args, '--trial' in args)
