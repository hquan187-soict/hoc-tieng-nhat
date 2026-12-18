"""Read-only projection of one frozen local tree. Never an import or a release."""
from collections import Counter
from hashlib import sha256
from io import BytesIO
import gzip
import json
import xml.etree.ElementTree as ET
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


# Preview only. The older source hash covers the archive, not the decoded XML.
KANJI_GZ = 'fcae8b8694d8cb96f4a68a6468cd439cb61dc3cd4139d6dcbe3636857dedbab2'
KANJI_XML = 'e0d486151a01d3e45db6bacf2cf10a2790f38a876ebddf0a9386e776a03c671e'


def restore_readings(card, readings):
    original = card['readings']
    # Only the N4 import and N5 supplement retained every Japanese reading, in order.
    # Other files deliberately selected a subset. Never fill gaps from the dictionary.
    complete = card['level'] == 'N4' or (
        card['level'] == 'N5' and card['source']['sha256'] == KANJI_XML)
    if not readings or card['reading'] not in readings or card['reading'] not in original:
        raise ValueError('Unverified main reading: ' + card['id'])
    if not complete:
        if not set(original).issubset(readings):
            raise ValueError('Unverified subset: ' + card['id'])
        return card
    flattened = [r.strip('-').split('.')[0] for r in readings]
    if original != flattened:
        raise ValueError('Unverified reading order: ' + card['id'])
    if readings == original:
        return card
    return dict(card, readings=readings, readingXmlSha256=KANJI_XML)


def kanji_projection(rows, base):
    archive = (base / '../p14/corpus-unattended-35/source/kanjidic2.xml.gz').read_bytes()
    xml = (base / 'batch02/snapshot/build/n4-r2/input/kanjidic2.xml').read_bytes()
    if (sha256(archive).hexdigest() != KANJI_GZ or sha256(xml).hexdigest() != KANJI_XML
            or gzip.decompress(archive) != xml):
        raise ValueError('Unverified KANJIDIC2 edition')
    wanted = {r['text'] for r in rows if r['kind'] == 'kanji'}
    indexed = {}
    for _, entry in ET.iterparse(BytesIO(xml)):
        if entry.tag != 'character':
            continue
        literal = entry.findtext('literal')
        if literal in wanted:
            if literal in indexed:
                raise ValueError('Duplicate KANJIDIC2 literal')
            indexed[literal] = [r.text for r in entry.findall('reading_meaning/rmgroup/reading')
                                if r.get('r_type') in ('ja_on', 'ja_kun')]
        entry.clear()
    result = []
    for card in rows:
        if card['kind'] == 'kanji':
            if card['source']['sha256'] not in (KANJI_GZ, KANJI_XML) or card['source']['id'] != card['text']:
                raise ValueError('Unverified KANJIDIC2 source: ' + card['id'])
            card = restore_readings(card, indexed.get(card['text']))
        result.append(card)
    return result
