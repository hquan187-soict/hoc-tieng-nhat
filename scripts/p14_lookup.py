"""Read-only projection of one frozen local tree. Never an import or a release."""
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path

from content.catalog import check

TREE_SHA = 'c04fd1a8335f285851c9ffe465e41373102fbb704817fbba715aa07908fe9d72'
CARD = 'n3-vocab-1440740'
FIELDS = ('id', 'level', 'kind', 'text', 'reading', 'readings', 'meaningVi', 'source', 'levelSource')


def verified_files(root: Path, digest: str):
    index = (root / 'candidate.sha256').read_bytes()
    if sha256(index).hexdigest() != digest:
        raise ValueError('Unpinned tree')
    # Check all referenced files, even those not served. Keep only verified JSON in RAM.
    size = len(index)
    data = {}
    for line in index.decode().splitlines():
        expected, name = line.split('  ', 1)
        path = root / name
        if not path.resolve().is_relative_to((root / 'candidate').resolve()):
            raise ValueError('Invalid path')
        raw = path.read_bytes()
        if sha256(raw).hexdigest() != expected:
            raise ValueError(f'Digest mismatch: {name}')
        if path.suffix == '.json':
            size += len(raw)
            if size > 8 * 1024 * 1024:
                raise ValueError('Local text budget exceeded')
            data[name] = raw
    return data


def hold_reason(row):
    kind = row['kind']
    if kind not in ('vocabulary', 'kanji'):
        return 'outside_lookup'
    source, label = row['source'], row['levelSource']
    if (check(row) or source.get('status') != 'VERIFIED' or source.get('license') != 'CC BY-SA 4.0'
            or not all(source.get(k) for k in ('id', 'publisher', 'version', 'url', 'sha256', 'licenseUrl'))
            or (label['classification'] == 'community' and label.get('status') != 'VERIFIED')):
        return 'source'
    if kind == 'kanji':
        return None if source['id'] == row['text'] else 'literal'
    senses = [s['sense'] for s in (source, label) if 'sense' in s]
    if not senses or any(type(n) is not int or n < 1 or n != senses[0] for n in senses):
        return 'sense'
    return None


def lookup(root, sample):
    files = verified_files(root, TREE_SHA)
    overlay = next(r for r in sample if r['id'] == CARD)
    counts = Counter()
    cards = []
    for raw in files.values():
        for r in json.loads(raw):
            reason = hold_reason(r)
            counts[r['level'], r['kind'], reason or 'visible'] += 1
            if reason:
                continue
            card = {k: r[k] for k in FIELDS}
            if r['id'] == CARD:
                if any(card[k] != overlay[k] for k in FIELDS if k not in ('meaningVi', 'readings')):
                    raise ValueError('Wrong overlay target')
                card['overlay'] = overlay['overlay']
                card['meaningVi'] = overlay['meaningVi']
            cards.append(card)
    for group, count in sorted(counts.items()):
        print(*group, count)
    if not cards or len({r['id'] for r in cards}) != len(cards):
        raise ValueError('Invalid lookup selection')
    return sorted(cards, key=lambda row: (-int(row['level'][1]), row['kind'], row['id']))
