"""Synthetic preflight only. No external paths, database, credentials or clock."""
from hashlib import sha256
from pathlib import Path
import sys
from tempfile import TemporaryDirectory


def fingerprint(path):
    data = path.read_bytes()
    return len(data), sha256(data).hexdigest()


def preflight(source, vault, target, candidate, expected, spare, age_hours, cursor):
    paths = [path.resolve(strict=True) for path in (source, vault, target)]
    if any(a == b or a in b.parents or b in a.parents for i, a in enumerate(paths) for b in paths[i+1:]):
        return 'overlap'
    if any(target.iterdir()):
        return 'target-not-empty'
    if spare < expected[0]:
        return 'capacity'
    if candidate.is_symlink() or candidate.resolve().parent != paths[1] or not candidate.is_file():
        return 'missing-or-wrong-location'
    if fingerprint(candidate) != expected:
        return 'readback'
    if age_hours is None or not 0 <= age_hours <= 24:
        return 'age'
    if cursor != 'fixture-3':
        return 'missed-checkpoint'
    return 'preflight-only'


def main():
    if len(sys.argv) != 1:
        raise SystemExit('No arguments allowed')
    with TemporaryDirectory(prefix='p15-synthetic-') as tmp:
        source, vault, target = (Path(tmp) / name for name in ('source', 'vault', 'empty-target'))
        for folder in (source, vault, target):
            folder.mkdir()
        # Opaque synthetic bytes, no database or encryption exercise.
        good = [vault / name for name in ('generation-1', 'generation-2')]
        for path in good:
            path.write_bytes(path.name.encode())
        saved = [fingerprint(p) for p in good]
        sample = source / 'fixture'
        sample.write_bytes(b'synthetic-generation-3')
        expected = fingerprint(sample)
        candidate = vault / 'candidate'

        def check(label, want, **changes):
            inputs = dict(source=source, vault=vault, target=target, candidate=candidate,
                          expected=expected, spare=expected[0], age_hours=24, cursor='fixture-3')
            result = preflight(**(inputs | changes))
            if result != want or saved != [fingerprint(p) for p in good] or fingerprint(sample) != expected:
                raise RuntimeError(label)
            print('PASS', label, result)

        check('no-copy', 'missing-or-wrong-location')
        check('source-is-not-copy', 'missing-or-wrong-location', candidate=sample)
        check('low-space', 'capacity', spare=expected[0]-1)
        candidate.write_bytes(b'X' * expected[0])
        check('same-length-corruption', 'readback')
        candidate.write_bytes(sample.read_bytes())
        alias = Path(tmp) / 'alias'
        alias.symlink_to(source, target_is_directory=True)
        check('alias', 'overlap', target=alias)
        nested = vault / 'nested'
        nested.mkdir()
        check('nested', 'overlap', target=nested)
        occupied = Path(tmp) / 'occupied'
        occupied.mkdir()
        (occupied / 'prior').touch()
        check('occupied', 'target-not-empty', target=occupied)
        check('unknown-age', 'age', age_hours=None)
        check('late', 'age', age_hours=25)
        check('earlier-cursor', 'missed-checkpoint', cursor='fixture-2')
        check('boundary', 'preflight-only')
        if any(target.iterdir()):
            raise RuntimeError('unexpected target write')
        print('Preserved two prior copies, source unchanged, target empty. Fixture SHA256', expected[1])


if __name__ == '__main__':
    main()
