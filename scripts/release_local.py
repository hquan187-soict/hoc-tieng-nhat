"""Publish the personal catalog using the loopback Worker and Supabase Postgres."""
import argparse
import base64
import hashlib
import json
import os
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import Request
from urllib.error import HTTPError

from check_p09_restore_http import HTTP, fixture_bearer, request, upstream, worker
from drill_p09_backup import (ROOT, OWNER, NEW_SESSION, OUTSIDER, OUTSIDER_SESSION,
                              claims, database, event, owner_rows, push, user_rows, sql)
from content.catalog import stats
from content.course import KINDS, validate

CONTENT = ROOT / 'content'


def entry(row):
    key = row['id']
    grammar = row['kind'] == 'grammar'
    source = row['source']
    meaning = row['explanation'] if grammar else row['meaningVi']
    questions = []
    for i, q in enumerate([row] if grammar else row.get('questions', [])):
        questions.append(dict(id=f'{key}-{i}', unitId=key, kind='context',
                              prompt=q['question'] if grammar else q['prompt'], choices=q['choices'],
                              answers=[q['answer']], explanation=q.get('explanation', meaning),
                              hints=['Đọc lại câu hỏi.', 'Đối chiếu từng lựa chọn.']))
    if not questions:
        reading = row['readings'][0] if row['kind'] == 'vocabulary' else row['reading']
        questions.append(dict(id=key+'-recall', unitId=key, kind='jp-vn',
                              prompt=f"Nghĩa của {row['text']}（{reading}）là gì?",
                              answers=[meaning], explanation=meaning, hints=[reading, row['text']]))
    return dict(id=key, level=row['level'], kind=row['kind'], visibility='public',
                text=row['point'] if grammar else row['text'], readings=row.get('readings', []),
                romaji=[], formation=row.get('content', ''), relatedIds=[],
                source=dict(license='ORIGINAL', url='content/grammar', attribution='Học Tiếng Nhật') if grammar else
                dict(license=source['license'], url=source['url'], attribution=f"EDRDG · {source['version']} · {source['id']}"),
                senses=[dict(id=key, unitId=key, meaningKey=key, meaning=meaning)], questions=questions)


def mock(row, rows, version):
    items = []
    for index, q in enumerate(row['questions']):
        ref = rows.get(q.get('itemId'), {})
        skill = q['section']
        item = dict(id=f'q{index+1}', skill='recall' if skill == 'vocabulary' else skill,
                    prompt=q['prompt'], options=q['choices'], correct=q['choices'].index(q['answer']),
                    explanation=q['explanation'])
        if skill == 'reading':
            item['passage'] = q.get('passage') or ref['content']
        elif skill == 'listening':
            item['audio'] = q.get('transcript') or ref['content']
            item['trackId'] = Path(q['audio']['file']).stem if 'audio' in q else q['audioId']
        elif ref:
            item['entryId'] = ref['id']
        items.append(item)
    return dict(id=row['id'], level=row['level'], revision=f'r{version}', items=items)


def publish(url, version, rollback=False):
    def admin(action, **fields):
        data = json.dumps(dict(action=action, **fields), ensure_ascii=False).encode()
        req = Request(url + '/api/v1/admin/content-v2', data=data, headers={
            'Content-Type': 'application/json', 'Authorization': fixture_bearer(OUTSIDER, OUTSIDER_SESSION)})
        try:
            with HTTP.open(req, timeout=60) as response:
                return json.load(response)
        except HTTPError as error:
            raise RuntimeError((action, error.code, error.read()[:120])) from None

    manifest, count = assemble(version, admin)
    packs, sets, lessons, tracks = (manifest[k] for k in ('packs', 'sets', 'lessons', 'tracks'))
    draft = admin('preview', manifest=manifest)
    assert draft['entries'] == count and draft['sets'] == len(sets)
    key = draft['draftId']
    admin('import', manifest=manifest, draftId=key)
    assert admin('approve', draftId=key)['approved']
    assert admin('publish', draftId=key)['version'] == version
    result = request(url, '/api/v1/content-v2')
    assert result['manifest'] == manifest and len(result['sets']) == len(sets)
    if rollback:
        current = admin('inspect')
        previous = admin('rollback', generation=current['generation'])
        assert previous['version'] == version - 1
        assert request(url, '/api/v1/content-v2')['version'] == version - 1
        print('Verified rollback to', previous['version'])
    print(f"Published v{version}: {count} entries, {len(packs)} packs, {len(lessons)} lessons, {len(tracks)} tracks, {len(sets)} mocks")


def assemble(version, admin):
    def stage(kind, key, data):
        digest = hashlib.sha256(data).hexdigest()
        body = data.decode() if kind == 'pack' else base64.b64encode(data).decode()
        result = admin('stage-' + kind, body=body, sha256=digest)
        assert result == dict(sha256=digest, bytes=len(data))
        return dict(id=key, **result)

    rows = {r['id']: r for f in sorted(CONTENT.glob('*/*/*.json')) for r in json.loads(f.read_text())}
    entries = [entry(r) for r in rows.values() if r['kind'] in KINDS]
    entries.sort(key=lambda e: (-int(e['level'][1]), e['kind'] != 'vocabulary', e['id']))
    lessons = [r for r in rows.values() if r['kind'] in ('reading', 'listening')]
    course = json.loads((CONTENT / 'course.json').read_text())
    validate(course, [r for r in rows.values() if r['kind'] in KINDS])
    sets = [mock(r, rows, version) for r in rows.values() if r['kind'] == 'mock']
    paths = sorted(CONTENT.glob('*/*/*.m4a'))
    audio_files = {p.name: p for p in paths}
    referenced = set()
    for row in rows.values():
        for item in [row, *row.get('questions', [])]:
            audio = item.get('audio')
            if isinstance(audio, dict) and 'file' in audio:
                path = audio_files.get(audio['file'])
                referenced.add(audio['file'])
                if not path or hashlib.sha256(path.read_bytes()).hexdigest() != audio['sha256']:
                    raise ValueError(f'Missing or modified audio for {row["id"]}')
    if len(referenced) != len(paths):
        raise ValueError('Unreferenced or duplicate audio file')
    packs = []
    for i in range(0, len(entries), 150):
        payload = dict(schemaVersion=1, version=version, entries=entries[i:i+150])
        packs.append(stage('pack', f'pack-{len(packs)+1}', json.dumps(payload, ensure_ascii=False).encode()))
    tracks = []
    for path in paths:
        track = stage('audio', path.stem, path.read_bytes())
        tracks.append(dict(**track, license='LOCAL-TTS', credit='Kyoko · macOS', language='ja-JP', label=path.stem))
    manifest = dict(schemaVersion=2, fixture=False, version=version, packs=packs, sets=sets, tracks=tracks, lessons=lessons,
                    course=course)
    return manifest, len(entries)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--test', action='store_true')
    parser.add_argument('--serve', action='store_true')
    parser.add_argument('--export', type=int, metavar='VERSION')
    args = parser.parse_args()
    if not CONTENT.is_dir():
        parser.error('Personal catalog missing. See docs/operations.md.')
    if not (CONTENT / 'course.json').is_file():
        parser.error('Lesson plan missing. Run scripts/content/course.py --book PATH. See docs/operations.md.')
    counts, errors = stats(CONTENT)
    for level in counts:
        if not counts[level]['vocabulary'] or not counts[level]['listening']:
            parser.error(f'Incomplete catalog for {level}')
    if errors:
        raise ValueError(errors[:5])
    (ROOT / 'build').mkdir(exist_ok=True)
    if args.export is not None:
        if args.export < 1 or args.test or args.serve:
            parser.error('--export requires a positive version and runs alone')
        blobs = []
        def collect(action, body, sha256):
            data = body.encode() if action == 'stage-pack' else base64.b64decode(body)
            blobs.append(dict(action=action, body=body, sha256=sha256))
            return dict(bytes=len(data), sha256=hashlib.sha256(data).hexdigest())
        manifest, count = assemble(args.export, collect)
        path = ROOT / 'build' / f'release-v{args.export}.json'
        path.write_text(json.dumps(dict(manifest=manifest, blobs=blobs), ensure_ascii=False))
        print(path, count, 'entries,', len(blobs), 'blobs')
        return
    with database('catalog', persistent=not args.test) as db, TemporaryDirectory(dir=ROOT / 'build') as work:
        if not sql(db, f"SELECT id FROM auth.users WHERE id='{OWNER}';"):
            sql(db, owner_rows(NEW_SESSION) + user_rows(OUTSIDER, OUTSIDER_SESSION) +
                f"UPDATE htn_private.account_access SET is_admin=true WHERE user_id='{OUTSIDER}';")
        version = int(sql(db, '''SELECT greatest(coalesce(max(version),0),
                          (SELECT coalesce(max(version),0) FROM public.content_release))+1
                          FROM htn_private.content_v2_release;'''))
        with upstream(db, web=True) as api, worker(Path(work), api, 'catalog', port=8787) as url:
            publish(url, version)
            for level, count in counts.items():
                print(level, sum(v for k, v in count.items() if k != 'questions'), dict(count))
            if args.test:
                publish(url, version + 1, rollback=True)
                # The same revision must still accept an offline review after rollback.
                question = next(entry(r)['questions'][0] for r in
                                json.loads((CONTENT/'n5/vocabulary/items.json').read_text()) if r.get('questions'))
                review = dict(event(1), memoryUnitId=question['unitId'], mode='recognition', rating=None,
                              schedulerConfigId='00000000-0000-4000-8000-000000000006',
                              questionRevisionId=f"p06-{version}-{question['id']}", contentVersion=version)
                result = sql(db, 'BEGIN;' + claims(push(review), session=NEW_SESSION) + 'ROLLBACK;')
                assert json.loads(result)['accepted'] == [review['eventId']]
                logs = ROOT / 'build/verify-last'
                logs.mkdir(exist_ok=True)
                def check(name, command, **env):
                    log = logs / (name + '.log')
                    print('Running', name, log)
                    with log.open('w') as output:
                        result = subprocess.run(command, env={**os.environ, **env}, stdout=output,
                                                stderr=subprocess.STDOUT, timeout=420)
                    print(log.read_text())
                    result.check_returncode()

                check('chromium', ['pnpm', '--filter', '@htn/web', 'test:e2e', '--trace=off'], HTN_CATALOG_TEST='1')
                check('catalog-ios', ['bash', 'scripts/verify_ios_ui.sh'],
                      HTN_IOS_TEST_ONLY='HTNUITests/OfflineUITests/testPublishedCatalogOffline')
            if args.serve:
                subprocess.run(['pnpm','--filter','@htn/web','dev','--host','127.0.0.1','--port','5173','--strictPort'],check=True)


if __name__ == '__main__':
    main()
