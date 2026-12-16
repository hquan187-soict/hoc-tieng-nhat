"""Run from main with python3 -B scripts/check_p15_owner.py [--ios]. Synthetic loopback only."""
from collections import Counter
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import errno
import json
from pathlib import Path
import socket
import subprocess
import sys
import time
from tempfile import TemporaryDirectory
from threading import Thread
from uuid import uuid4

from check_p09_restore_http import FIXTURE_BEARER, worker
from drill_p09_backup import ROOT, OWNER, NEW_SESSION, database, sql, claims, sql_json, user_rows


@contextmanager
def fixture_rpc(db, hits):
    # Fake local Auth and a narrow PostgREST adapter. Role and pack checks run in PostgreSQL.
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
            if self.path == '/auth/v1/token?grant_type=password':
                if body != {'email': 'owner@example.invalid', 'password': 'fixtureonly'}:
                    return self.send_error(401)
                result = json.dumps({'user': {'id': OWNER}, 'access_token': FIXTURE_BEARER.removeprefix('Bearer ')})
            else:
                if self.headers.get('Authorization') != FIXTURE_BEARER:
                    return self.send_error(401)
                rpc = self.path.removeprefix('/rest/v1/rpc/')
                if rpc in ('htn_content_owner', 'htn_account_access'):
                    expression = f'to_jsonb(public.{rpc}())'
                elif rpc == 'htn_content_pack':
                    version = body.get('p_version')
                    assert version is None or type(version) is int
                    expression = f"public.htn_content_pack({version if version is not None else ''})"
                elif rpc == 'htn_sync_read':
                    expression = ("public.htn_sync_read((p->>'p_cursor')::uuid, (p->>'p_snapshot')::boolean, "
                                  f"coalesce((p->>'p_retained')::boolean,false)) FROM (SELECT {sql_json(body)} AS p) a")
                else:
                    return self.send_error(404)
                result = sql(db, claims(expression, OWNER, NEW_SESSION))
                if rpc == 'htn_content_owner':
                    assert result == 'true'
                hits[rpc] += 1
            data = result.encode()
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)

    with ThreadingHTTPServer(('127.0.0.1', 0), Handler) as server:
        thread = Thread(target=server.serve_forever)
        thread.start()
        try:
            yield f'http://127.0.0.1:{server.server_port}'
        finally:
            server.shutdown()
            thread.join()


def ios(work):
    # Export only committed app sources. Supply a standalone test in the disposable target.
    subprocess.run(['tar', '-xf', '-', '-C', work], check=True, input=subprocess.check_output(
        ['git', 'archive', 'HEAD', 'apps/ios', ':(exclude)apps/ios/HTNUITests'], cwd=ROOT))
    app = work / 'apps/ios'
    (app / 'HTNUITests').mkdir()
    (app / 'HTNUITests/OfflineUITests.swift').write_bytes((ROOT / 'scripts/p15/OwnerDownloads.swift').read_bytes())
    device = subprocess.check_output(['xcrun', 'simctl', 'create', 'P15-' + uuid4().hex[:8],
        'com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro', 'com.apple.CoreSimulator.SimRuntime.iOS-26-5'],
        text=True).strip()
    try:
        with (work / 'xcode.log').open('w') as log:
            result = subprocess.run(['xcodebuild', '-project', 'HTN.xcodeproj', '-scheme', 'HTN',
                '-destination', 'id=' + device, '-derivedDataPath', str(work / 'Derived'),
                '-parallel-testing-enabled', 'NO', '-disableAutomaticPackageResolution',
                '-only-testing:HTNUITests/OwnerDownloads/testOwnerDownloads', 'test'],
                cwd=app, stdout=log, stderr=subprocess.STDOUT, timeout=320)
        lines = (work / 'xcode.log').read_text().splitlines()
        for line in lines:
            if 'Test Case ' in line or 'error:' in line or '** TEST ' in line:
                print(line.split('error:')[0][:180], flush=True)
        result.check_returncode()
        assert any('testOwnerDownloads' in line and 'passed' in line for line in lines)
    finally:
        subprocess.run(['xcrun', 'simctl', 'shutdown', device], capture_output=True)
        subprocess.run(['xcrun', 'simctl', 'delete', device], check=True)


def wait_for_port(port, timeout=90):
    # Both clients require 8787. Worker exit can precede TCP TIME_WAIT expiry.
    # Keep exclusive bind even on macOS where reuse can shadow a wildcard listener.
    deadline = time.monotonic() + timeout
    waiting = False
    while True:
        with socket.socket() as probe:
            try:
                probe.bind(('127.0.0.1', port))
                if waiting:
                    print(f'Loopback {port} available', flush=True)
                return
            except OSError as error:
                remaining = deadline - time.monotonic()
                if error.errno != errno.EADDRINUSE or remaining <= 0:
                    raise
        if not waiting:
            print(f'Waiting up to {timeout}s for loopback {port}', flush=True)
            waiting = True
        time.sleep(min(1, remaining))


def main():
    assert sys.argv[1:] in ([], ['--ios'])
    simulator = bool(sys.argv[1:])
    for port in ([8787] if simulator else [5173, 8787]):
        wait_for_port(port)
    hits = Counter()
    with TemporaryDirectory(prefix='p15-owner-') as tmp, database('p15owner') as db:
        sql(db, user_rows(OWNER, NEW_SESSION) +
            f"UPDATE htn_private.account_access SET is_owner=true WHERE user_id='{OWNER}';")
        entries = [row for row in json.loads((ROOT / 'packages/content/fixtures/release-1.json').read_text())
                   if row['visibility'] == 'public']
        version = int(sql(db, f'SELECT htn_private.build_content_release({sql_json(entries)});'))
        sql(db, f'UPDATE htn_private.content_state SET active={version}, generation=1 WHERE singleton IS TRUE;')
        pack = json.loads(sql(db, claims('public.htn_content_pack()', OWNER, NEW_SESSION)))
        assert pack['version'] == version
        print('Fixture version', version, 'entries', len(entries), 'pack SHA256', pack['sha256'], flush=True)
        with fixture_rpc(db, hits) as origin, worker(Path(tmp), origin, Path(tmp).name, port=8787):
            if simulator:
                ios(Path(tmp))
            else:
                subprocess.run(['node', 'e2e/p15-owner.mjs', str(version), str(len(entries)), pack['sha256']],
                               cwd=ROOT / 'apps/web', timeout=70, check=True)
        print('Successful SQL calls', dict(hits))
        assert hits['htn_account_access'] and hits['htn_content_pack'] >= 1
        assert hits['htn_content_owner'] >= hits['htn_content_pack'] + 3
    print('PASS local owner downloads, temporary services stopped')


if __name__ == '__main__':
    main()
