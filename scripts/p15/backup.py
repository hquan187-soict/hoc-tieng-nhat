"""ADR-008. Keep plaintext in memory and restore only into isolated tmpfs."""
import argparse
from datetime import datetime
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from uuid import UUID, uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from check_p15_joint import SCOPE, marks
from drill_p09_backup import database, encode, sql_json, user_rows

# A single statement captures the journals and only the catalog versions needed
# by their foreign keys and question checks. No auth rows or AAC files.
# The backup before a deploy reads a server that does not have the newest table yet.
NEWEST = 'htn_private.course_choice'
QUERY = """
WITH o AS (SELECT (SELECT user_id FROM htn_private.account_access WHERE is_owner) id),
versions AS (SELECT DISTINCT content_version FROM public.review_event, o WHERE owner_id=o.id),
v2 AS (SELECT r.* FROM htn_private.content_v2_release r JOIN versions ON version=content_version)
SELECT jsonb_build_object(
'owner', o.id,
'packs', (SELECT coalesce(jsonb_agg(p ORDER BY version),'[]') FROM htn_private.content_pack p
          JOIN versions ON version=content_version),
'releases', (SELECT coalesce(jsonb_agg(v2 ORDER BY version),'[]') FROM v2),
'blobs', (SELECT coalesce(jsonb_agg(b ORDER BY digest),'[]') FROM htn_private.content_v2_blob b
          WHERE kind='pack' AND digest IN
          (SELECT ref->>'sha256' FROM v2, jsonb_array_elements(manifest->'packs') ref)),
'rows', jsonb_build_object(FIELDS)) FROM o;"""


def query(statement, container=None):
    if container:
        cmd = ['docker', 'exec', '-i', container, 'psql', '-U', 'postgres', '-d', 'postgres']
    else:
        cmd = [shutil.which('psql') or '/opt/homebrew/opt/libpq/bin/psql']
    return subprocess.run([*cmd, '-XqAtw', '-v', 'ON_ERROR_STOP=1'], input=statement.encode(),
                          capture_output=True, check=True, timeout=180).stdout


def crypt(mode, data):
    return subprocess.run(['gpg', '--no-symkey-cache', '--output', '-', mode],
                          input=data, stdout=subprocess.PIPE, check=True).stdout


def statement(container):
    ready = query(f"SELECT to_regclass('{NEWEST}') IS NOT NULL;", container).strip() == b't'
    return QUERY.replace('FIELDS', ','.join(
        f"'{t}', (SELECT coalesce(jsonb_agg(t ORDER BY {key}), '[]') FROM {t} t WHERE owner_id=o.id)"
        for t, key in SCOPE.items() if ready or t != NEWEST))


def backup(folder, container, cipher=crypt):
    source = json.loads(query(statement(container), container))
    UUID(source['owner'])
    source['state'] = marks(source['rows'])
    sealed = cipher('--symmetric', encode(source))
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    path = folder / (datetime.now().strftime('htn-%Y%m%d-%H%M%S-') + uuid4().hex[:8] + '.gpg')
    with path.open('xb') as out:
        out.write(sealed)
    return path


def insert(table, rows):
    return f'INSERT INTO {table} SELECT * FROM jsonb_populate_recordset(NULL::{table},{sql_json(rows)});'


def check(path, cipher=crypt):
    source = json.loads(cipher('--decrypt', path.read_bytes()))
    owner = UUID(source['owner'])
    rows = source['rows']
    if set(rows) | {NEWEST} != set(SCOPE) or marks(rows) != source['state']:
        raise ValueError('invalid snapshot')
    commands = ['BEGIN;', user_rows(owner, uuid4()),
                f"UPDATE htn_private.account_access SET is_owner=true WHERE user_id='{owner}';"]
    for pack in source['packs']:
        entries = json.loads(pack['payload'])['entries']
        commands.append(f"SELECT htn_private.register_catalog({int(pack['version'])},{sql_json(entries)});")
    commands += [insert('htn_private.content_pack', source['packs']),
                 insert('htn_private.content_v2_blob', source['blobs']),
                 insert('htn_private.content_v2_release', source['releases'])]
    commands.extend(insert(t, rows[t]) for t in SCOPE if t in rows)
    # The local seed owns versions 1 and 2. A real snapshot may start at version 2.
    bundled = {p['version'] for p in source['packs'] + source['releases']}
    seed = any(row['content_version'] in {1, 2} - bundled for row in rows['public.review_event'])
    with database('restore', seed=seed) as target:
        query('\n'.join(commands + ['COMMIT;']), target)
        restored = json.loads(query(statement(target), target))['rows']
        result = marks({t: restored[t] for t in rows})
        if result != source['state'] or any(restored[t] for t in restored if t not in rows):
            raise ValueError('restore mismatch')
    print('PASS', {t: v[0] for t, v in result['tables'].items()},
          'cursor', result['cursor'], 'notebook', result['notebook'])


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(required=True, dest='action')
    sub.add_parser('export')
    sub.add_parser('check').add_argument('path', type=Path)
    args = parser.parse_args()
    try:
        os.umask(0o077)
        if sys.stdin.isatty():
            os.environ.setdefault('GPG_TTY', os.ttyname(sys.stdin.fileno()))
        if args.action == 'export':
            if not os.getenv('BACKUP_DIR'):
                parser.error('BACKUP_DIR required')
            remote = os.getenv('BACKUP_SERVICE')
            if remote:
                os.environ['PGSERVICE'] = remote
            print(backup(Path(os.environ['BACKUP_DIR']), None if remote else 'htn-content-local'))
        else:
            check(args.path)
    except Exception as error:
        sys.exit('FAIL ' + type(error).__name__)
