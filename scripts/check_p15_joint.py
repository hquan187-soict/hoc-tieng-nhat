"""Two synthetic generations, separate reference and clean restore targets. No external inputs or persistent database."""
from hashlib import sha256
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from time import monotonic
from uuid import uuid4

from drill_p09_backup import (CONFIG, EXERCISE_ENTRIES, NEW_SESSION, OWNER, SCHEMA, SEED,
                              SESSION, TABLES, claims, database, encode, event, gpg, gpg_home,
                              push, sql, sql_json, user_rows)

# Same five public tables as the P09 drill plus the private notebook journal and course choices.
SCOPE = {f'public.{name}': key for name, key in TABLES.items()}
SCOPE['htn_private.notebook_operation'] = 'sequence'
SCOPE['htn_private.course_choice'] = 'revision'


def digest(data):
    return sha256(data).hexdigest()


def snapshot(db):
    # One statement, one MVCC snapshot. Use the fixture operator for private table IO only.
    fields = [f"'{table}', (SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY {key}), '[]'::jsonb) "
              f"FROM {table} t WHERE owner_id='{OWNER}')" for table, key in SCOPE.items()]
    return json.loads(sql(db, 'SELECT jsonb_build_object(' + ','.join(fields) + ');'))


def owner_read(db, session, expression):
    return json.loads(sql(db, claims(expression, OWNER, session)))


def prepare(db, session):
    sql(db, user_rows(OWNER, session) +
        f"UPDATE htn_private.account_access SET is_owner=true WHERE user_id='{OWNER}';")
    assert owner_read(db, session, 'to_jsonb(public.htn_content_owner())') is True
    entries = json.loads(EXERCISE_ENTRIES.read_text())
    version = int(sql(db, f'SELECT htn_private.build_content_release({sql_json(entries)});'))
    pack = owner_read(db, session, f'public.htn_content_pack({version})')
    assert digest(pack['payload'].encode()) == pack['sha256']
    return version, pack['sha256']


def populate(db, version):
    question = json.loads(EXERCISE_ENTRIES.read_text())[0]['questions'][0]
    exercise = dict(event(1), contentVersion=version, memoryUnitId=question['unitId'],
                    questionRevisionId=f"p06-{version}-{question['id']}", mode='recall')
    sql(db, claims(f"public.htn_memory_configure('{CONFIG}', 0.92)"))
    second = event(2)
    for row in (exercise, second):
        result = owner_read(db, SESSION, push(row))
        assert result['accepted'] == [row['eventId']]
    undo = owner_read(db, SESSION, f"public.htn_memory_undo('{second['eventId']}')")
    assert undo['eventId'] == second['eventId']
    folder, note, change = (str(uuid4()) for _ in range(3))
    ops = [dict(kind='folder', at=1, id=folder, parent=None, name='Fixture'),
           dict(kind='note', at=2, id=change, noteId=note, folder=folder, base=None,
                title='Fixture', body='復習', deleted=False)]
    ops.append(dict(ops[1], id=str(uuid4()), base=change, at=3, body='復習 · ôn tập'))
    assert owner_read(db, SESSION, f'public.htn_notebook_exchange(0,{sql_json(ops)})') == {
        'cursor': 3, 'operations': ops}
    choices = [dict(key='place', value=dict(lesson=14, held=None), at=1), dict(key='known:fixture', value=True, at=1)]
    assert owner_read(db, SESSION, f'public.htn_course_exchange(0,{sql_json(choices)})') == {
        'cursor': 2, 'more': False, 'changes': choices}


def view(db, session):
    return (owner_read(db, session, 'public.htn_sync_read(NULL,true)'),
            owner_read(db, session, "public.htn_notebook_exchange(0,'[]'::jsonb)"),
            owner_read(db, session, "public.htn_course_exchange(0,'[]'::jsonb)"))


def check_links(data, generation):
    assert set(data) == set(SCOPE) and len(data) == 7
    for table, key in SCOPE.items():
        rows = data[table]
        assert rows and all(row['owner_id'] == OWNER for row in rows)
        assert len({row[key] for row in rows}) == len(rows)
    events = data['public.review_event']
    ids = {row['id'] for row in events}
    assert len(ids) == generation + 1 and ids == {row['change']['event']['eventId'] for row in data['public.review_journal']
                                    if row['change']['type'] == 'review.completed'}
    assert {row['target_event_id'] for row in data['public.review_invalidation']} == {event(2)['eventId']}
    for row in events:
        assert row['id'] == row['body']['eventId']
        assert row['device_id'] == data['public.sync_device'][0]['id']
        assert row['body']['schedulerConfigId'] == data['public.scheduler_config'][0]['id']
        assert row['body']['memoryUnitId'] == row['memory_unit_id']
        assert row['body']['contentVersion'] == row['content_version']
    notebook = data['htn_private.notebook_operation']
    assert all(row['operation_id'] == row['payload']['id'] for row in notebook)
    folder, first, *edits = [row['payload'] for row in notebook]
    assert len(edits) == generation and first['folder'] == folder['id']
    previous = first
    for edit in edits:
        assert edit['folder'] == folder['id'] and edit['noteId'] == first['noteId']
        assert edit['base'] == previous['id']
        previous = edit


def advance(db):
    third = event(3)
    assert owner_read(db, SESSION, push(third))['accepted'] == [third['eventId']]
    prior = view(db, SESSION)[1]['operations'][-1]
    edit = dict(prior, at=4, base=prior['id'], id=str(uuid4()), body='復習 · lần hai')
    assert owner_read(db, SESSION, f'public.htn_notebook_exchange(3,{sql_json([edit])})') == {
        'cursor': 4, 'operations': [edit]}


def marks(rows):
    return dict(cursor=(rows['public.review_journal'] or [{'cursor': None}])[-1]['cursor'],
                notebook=(rows['htn_private.notebook_operation'] or [{'sequence': 0}])[-1]['sequence'],
                tables={table: [len(rows[table]), digest(encode(rows[table]))] for table in SCOPE if table in rows})


def capture(db, generation, catalog, vault, refs, home):
    tick = monotonic()
    rows = snapshot(db)
    check_links(rows, generation)
    rpc = view(db, SESSION)
    state = marks(rows)
    assert (rpc[0]['cursor'], rpc[1]['cursor']) == (state['cursor'], state['notebook'])
    sealed = gpg(home, '--cipher-algo', 'AES256', '--symmetric', data=encode(rows))
    manifest = encode(dict(generation=generation, source='p15-synthetic', owner=OWNER,
                           schema=SCHEMA, seed=digest(SEED), catalog=catalog, state=state,
                           size=len(sealed), sha256=digest(sealed)))
    # Pin before copying. The reference directory is outside the simulated archive store.
    ref = dict(manifest=digest(manifest), rpc=digest(encode(rpc)))
    (refs / f'{generation}.json').write_bytes(encode(ref))
    (vault / f'{generation}.json').write_bytes(manifest)
    (vault / f'{generation}.gpg').write_bytes(sealed)
    assert read_copy(vault, refs, generation)[0] == sealed
    print(f'G{generation} capture={monotonic()-tick:.3f}s bytes={len(sealed)} '
          f'archive={digest(sealed)} manifest={ref["manifest"]} rpc={ref["rpc"]}')
    print('state', encode(state).decode())
    return state


class CopyMismatch(ValueError):
    pass


def read_copy(vault, refs, generation):
    ref = json.loads((refs / f'{generation}.json').read_bytes())
    raw = (vault / f'{generation}.json').read_bytes()
    if digest(raw) != ref['manifest']:
        raise CopyMismatch('manifest')
    meta = json.loads(raw)
    assert (meta['generation'], meta['source'], meta['owner'], meta['schema'], meta['seed']) == (
        generation, 'p15-synthetic', OWNER, SCHEMA, digest(SEED))
    sealed = (vault / f'{generation}.gpg').read_bytes()
    if len(sealed) != meta['size'] or digest(sealed) != meta['sha256']:
        raise CopyMismatch('archive')
    return sealed, meta, ref


def restore(db, vault, refs, generation, home):
    tick = monotonic()
    sealed, meta, ref = read_copy(vault, refs, generation)
    data = json.loads(gpg(home, '--decrypt', data=sealed))
    check_links(data, generation)
    assert marks(data) == meta['state']
    assert not any(snapshot(db).values())
    assert list(prepare(db, NEW_SESSION)) == meta['catalog']
    inserts = [f'INSERT INTO {table} SELECT * FROM jsonb_populate_recordset(NULL::{table}, '
               f'{sql_json(data[table])});' for table in SCOPE]
    sql(db, 'BEGIN;\n' + '\n'.join(inserts) + '\nCOMMIT;')
    recovered = snapshot(db)
    check_links(recovered, generation)
    assert recovered == data and marks(recovered) == meta['state']
    assert digest(encode(view(db, NEW_SESSION))) == ref['rpc']
    print(f'PASS G{generation} rows={sum(map(len, recovered.values()))}, 7/7 tables, IDs, links, '
          f'both cursors, owner RPC, restore+checks={monotonic()-tick:.3f}s')


def main():
    if sys.argv[1:] or not __debug__:
        raise SystemExit('Run without arguments and with checks enabled')
    start = monotonic()
    with TemporaryDirectory(prefix='p15-vault-') as storage, TemporaryDirectory(prefix='p15-ref-') as reference:
        vault, refs = Path(storage), Path(reference)
        with database('p15source') as source, gpg_home() as home:
            catalog = prepare(source, SESSION)
            populate(source, catalog[0])
            print('schema', SCHEMA, 'seed', digest(SEED), 'catalog', *catalog)
            first = capture(source, 1, catalog, vault, refs, home)
            advance(source)
            second = capture(source, 2, catalog, vault, refs, home)
            assert first['cursor'] != second['cursor'] and first['notebook'] < second['notebook']
        print('Source DB and capture GPG home removed before recovery')
        with database('p15latest') as target, gpg_home() as home:
            restore(target, vault, refs, 2, home)
        # Simulate incomplete retrieval in separate directories. Never mutate the good copies.
        for fault in ('manifest', 'archive', 'missing'):
            trial = vault / fault
            trial.mkdir()
            (trial / '2.json').write_bytes((vault / ('1.json' if fault == 'manifest' else '2.json')).read_bytes())
            if fault != 'missing':
                raw = (vault / '2.gpg').read_bytes()
                (trial / '2.gpg').write_bytes(bytes([raw[0] ^ 1]) + raw[1:] if fault == 'archive' else raw)
            with database('p15fallback') as target, gpg_home() as home:
                try:
                    restore(target, trial, refs, 2, home)
                except CopyMismatch as error:
                    assert str(error) == fault
                except FileNotFoundError as error:
                    assert fault == 'missing' and Path(error.filename) == trial / '2.gpg'
                else:
                    raise AssertionError('unexpected write')
                assert not any(snapshot(target).values())
                assert sql(target, f"SELECT count(*) FROM auth.users WHERE id='{OWNER}'") == '0'
                print(f'PASS G2 {fault} stopped before writes, empty target. Explicit G1 drill follows.')
                restore(target, vault, refs, 1, home)
        for generation in (1, 2):
            read_copy(vault, refs, generation)
        print('PASS both original copies unchanged. Older generation is behind, no cutover.')
    print(f'CLEAN temporary DBs and fixture files. Total seconds={monotonic()-start:.3f}')


if __name__ == '__main__':
    main()
