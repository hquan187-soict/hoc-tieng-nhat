#!/usr/bin/env python3
"""Check the existing CMS pack boundary over loopback using only synthetic data."""

from hashlib import sha256
import json
from pathlib import Path
from subprocess import check_output
from tempfile import TemporaryDirectory
from urllib.error import HTTPError
from urllib.request import Request

from check_p09_restore_http import HTTP, fixture_bearer, upstream, worker
from drill_p09_backup import OUTSIDER, OUTSIDER_SESSION, ROOT, claims, database, encode, sql, sql_json, user_rows


def install_exercise_release(container, entries):
    version = int(sql(container, f"SELECT htn_private.build_content_release({sql_json(entries)});"))
    pack = sql(container, claims(f"public.htn_content_pack({version})", OUTSIDER, OUTSIDER_SESSION, 'aal2'))
    return version, json.loads(pack)['sha256']


def run():
    fixture = json.loads(check_output(['node', '--input-type=module', '-e', '''
        import { makeFixtureRelease } from './apps/web/local-preview/p14-release-fixture.ts';
        const { manifest, packs } = makeFixtureRelease(2);
        console.log(JSON.stringify({ manifest, packs }));
    '''], cwd=ROOT))
    first, second = [json.loads(pack['payload'])['entries'] for pack in fixture['packs']]
    assert (len(first), len(second)) == (200, 1)
    assert len(encode({'action': 'preview', 'entries': first + second})) < 131_072
    with TemporaryDirectory(prefix='p14-worker-manifest-') as tmp, database('p14-manifest') as container:
        sql(container, user_rows(OUTSIDER, OUTSIDER_SESSION) +
            f"UPDATE htn_private.account_access SET is_admin = true, is_owner = true WHERE user_id = '{OUTSIDER}';")
        seed = json.loads((ROOT / 'packages/content/fixtures/release-1.json').read_text())
        baseline_version, digest = install_exercise_release(container, [entry for entry in seed if entry['visibility'] == 'public'])
        sql(container, f'UPDATE htn_private.content_state SET generation = 1, active = {baseline_version} WHERE singleton IS TRUE;')
        count_before = sql(container, 'SELECT count(*) FROM public.content_release;')
        with upstream(container, web=True) as rpc_origin, worker(Path(tmp), rpc_origin, Path(tmp).name) as origin:
            def call(path, body=None):
                request = Request(origin + '/api/v1/' + path, data=encode(body) if body is not None else None,
                                  headers={'Authorization': fixture_bearer(OUTSIDER, OUTSIDER_SESSION),
                                           'Content-Type': 'application/json'})
                try:
                    with HTTP.open(request, timeout=15) as response:
                        return response.status, json.load(response)
                except HTTPError as response:
                    return response.code, json.load(response)

            def preview(**shape):
                return call('admin/content', {'action': 'preview', **shape})

            active = call('content')
            inspect = call('admin/content', {'action': 'inspect'})
            assert active[0] == inspect[0] == 200 and inspect[1]['drafts'] == []
            envelope = active[1]
            assert envelope['version'] == baseline_version and envelope['sha256'] == digest
            assert sha256(envelope['payload'].encode()).hexdigest() == digest
            assert 'entries' in json.loads(envelope['payload']) and 'packs' not in envelope

            rejected = (400, {'code': 'INVALID_ENTRIES'})
            assert preview(**fixture) == rejected
            print('PASS: POST preview with manifest + two packs -> HTTP 400 INVALID_ENTRIES.')
            assert preview(entries=first + second) == rejected
            print('PASS: POST preview with 201 flat entries -> HTTP 400 INVALID_ENTRIES (body below fixture transport limit).')
            baseline_count = len(json.loads(envelope['payload'])['entries'])
            for rows in (first, second):
                expected = (200, {'added': len(rows), 'updated': 0, 'unchanged': 0, 'removed': baseline_count})
                assert preview(entries=rows) == expected
                assert preview(entries=rows, manifest=fixture['manifest']) == expected
            print('PASS: 200 and 1 are independent replacement previews; extra manifest metadata changes neither result.')

            assert call('content') == active and call(f'content/{baseline_version}') == active
            assert call('admin/content', {'action': 'inspect'}) == inspect
            assert sql(container, 'SELECT count(*) FROM public.content_release;') == count_before
            print('PASS: active/versioned GET still returns one schemaVersion 1 payload. Drafts, generation and release count unchanged.')
    print('CLEAN: temporary loopback Worker, RPC bridge and network-none PostgreSQL stopped. No CMS import/approval/publish.')


if __name__ == '__main__':
    run()
