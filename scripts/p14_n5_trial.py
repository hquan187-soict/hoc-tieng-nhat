"""Build private N5 trials from pinned tables and a local shortlist. No catalog writes."""
import csv
import json
from hashlib import sha256
from pathlib import Path

DOCS = Path(__file__).resolve().parents[1] / 'docs/packages'
VERSION = 'n5-meaning-v1'
EXTENDED = 'n5-meaning-v2'
# IDs also define distractor order. Time and place are tested separately.
ORDERS = ((3, 1, 2), (2, 4, 5), (5, 4, 3), (1, 4, 2), (3, 5, 1),
          (6, 7, 8), (8, 9, 7), (6, 8, 7), (9, 6, 8), (9, 10, 7))
# Never contrast the three motion verbs without context. V29/30 are the only adjectives.
MORE = ((12, 13, 11), (12, 14, 15), (14, 13, 12), (11, 15, 14), (15, 12, 11),
        (17, 18, 16), (17, 16, 18), (16, 18, 17), (20, 18, 19), (20, 19, 18),
        (22, 28, 21), (21, 22, 26), (23, 27, 21), (28, 22, 24), (27, 25, 26),
        (26, 28, 27), (26, 21, 27), (28, 22, 23), (30, 29, 5), (3, 29, 30))
EXTENDED_PIN = '411c03bfbd235ebf30b436a4ee1d56e8af769dbc1f995115ff258ae97f2889f8'
PIN = '76d6fbb4c2c2d645388772991edeebdd0e2f58b16ad9816083895b4a3d2807f9'


def pinned(name, digest):
    raw = (DOCS / name).read_bytes()
    if sha256(raw).hexdigest() != digest:
        raise ValueError('Review changed: ' + name)
    return raw.decode().splitlines()


def pack(version=VERSION):
    orders = {VERSION: ORDERS, EXTENDED: ORDERS + MORE}[version]
    lines = pinned('P14-N5-EDRDG-internal-candidate.md',
                   '0ea370ee863064093c0cd54df211a1466f3f3e9bcbd58ffab5cc932c296c284a')
    rights = pinned('P14-N5-web-source-review.md',
                    '17753bb8a0706e247970096b91a6b05e620458b930f03f08f0da8469c6a0a39c')
    table = [[cell.strip() for cell in line.split('|')[1:-1]] for line in lines if line.startswith('| ')]
    common = [line[2:] for line in lines if line.startswith('- ')][:4]
    source = next(row for row in table if row[0] == 'J')
    rows = []
    for n in range(1, len(orders) + 1):
        key = f'N5-CAND-V{n:02}/r1'
        row = next(row for row in table if row[0] == key)
        _, _, word, reading, meaning, ref = row
        digest = sha256(json.dumps([common, source, row], ensure_ascii=False,
                                   separators=(',', ':')).encode()).hexdigest()
        if (f'{key} approved {digest}' not in lines or
                f'| `{key}` | {word} | {ref} | `{digest[:12]}` | Đã chốt |' not in rights):
            raise ValueError('No matching approval: ' + key)
        _, seq, sense = ref.split(' · ')
        rows.append(dict(id=key, revision=key + '/meaning-v1', unit=f'local-n5-{seq}-{sense.split()[1]}-meaning',
                         word=word, reading=reading, meaning=meaning, ref=ref, digest=digest))
    for row, order in zip(rows, orders, strict=True):
        row['options'] = [rows[i - 1]['meaning'] for i in order]
    return dict(version=version, source=source, credit=common, rows=rows)


BANK = 'n5-meaning-v3'
BANK_PIN = '71f1b409989b44867864a1857e142aeecf7e1c95a9ef9cbb8a1ddd4a101373b5'
BANK_COUNT = 171
PROPOSAL = 'e7f66773a848a124e33c4c1599c02aab5c1e2fcdded540d98371708715e9f63f'
# Keep the original choices and prompt. Withhold ambiguous glosses instead of editing them.
HOLD = {
    'n5-kanji-51fa', 'n5-kanji-6c17',  # 出, 気
    'n5-vocab-1202450', 'n5-vocab-1243850', 'n5-vocab-1326980',  # 開ける, 九日, 取る
    'n5-vocab-1436560', 'n5-vocab-1462900', 'n5-vocab-1554310', 'n5-vocab-1580640',  # 閉まる, 二日, 料理, 人
}


def bank(root):
    raw = (root / 'owner-gap-503de1c/meaning.tsv').read_bytes()
    if sha256(raw).hexdigest() != PROPOSAL:
        raise ValueError('Wrong N5 proposal')
    files = {}
    rows = []
    for p in csv.DictReader(raw.decode().splitlines(), delimiter='\t'):
        key = p['id']
        if p['proposal'] != 'propose' or key in HOLD:
            continue
        kind = 'kanji' if key.startswith('n5-kanji-') else 'vocabulary'
        if kind not in files:
            data = (root / 'preview01/candidate/n5' / kind / 'items.json').read_bytes()
            if sha256(data).hexdigest() != p['file_sha256']:
                raise ValueError('Wrong N5 source: ' + kind)
            files[kind] = {item['id']: item for item in json.loads(data)}
        item = files[kind][key]
        source = item['source']
        label = item['levelSource']
        q = item['questions'][int(p['question_index_1']) - 1]
        digest = sha256(json.dumps(q, sort_keys=True, ensure_ascii=False, separators=(',', ':')).encode()).hexdigest()
        if (digest != p['question_sha256'] or q['kind'] != 'meaning' or q['answer'] != item['meaningVi']
                or source['version'] != p['source_version'] or source['sha256'] != p['source_sha256']
                or any(s['status'] != 'VERIFIED' or s['license'] != 'CC BY-SA 4.0' for s in (source, label))):
            raise ValueError('Unverified question: ' + key)
        ref = (f"KANJIDIC2 · U+{ord(item['text']):04X}" if kind == 'kanji'
               else f"JMdict · {source['id']} · sense {source['sense']}")
        rows.append(dict(id=key, revision=key + '/meaning-' + digest[:12], unit='local-' + key + '-meaning',
                         word=item['text'], reading=item['reading'], meaning=q['answer'], options=q['choices'],
                         prompt=q['prompt'], ref=ref, digest=digest, source=source, levelSource=label))
    return dict(version=BANK, rows=rows, credit=pack()['credit'][:3] + [
        'Chọn nghĩa, dịch sang tiếng Việt và biên soạn câu luyện từ JMdict và KANJIDIC2. '
        'Nhãn cộng đồng OpenJLPT v0.2.0 · Jonathan Waller / EDRDG · https://github.com/evanclan/OpenJLPT/tree/v0.2.0'],
        source=['J+K', 'JMdict và KANJIDIC2', 'https://www.edrdg.org/edrdg/licence.html', '13–14/12/2026'])


def checked(data):
    rows = data['rows']
    count, pin = {VERSION: (10, PIN), EXTENDED: (30, EXTENDED_PIN),
                  BANK: (BANK_COUNT, BANK_PIN)}.get(data['version'], (None, None))
    if len(rows) != count:
        raise ValueError('Wrong version or missing item')
    for row in rows:
        if len(row['options']) != 3 or len(set(row['options'])) != 3 or row['options'].count(row['meaning']) != 1:
            raise ValueError('Invalid answer')
    raw = json.dumps(data, ensure_ascii=False, separators=(',', ':')).encode()
    if sha256(raw).hexdigest() != pin:
        raise ValueError('Trial digest mismatch')
    return raw


def bundle(root=None):
    # Both pins travel inside the build-time payload hash. Never key a draft by the bundle.
    trials = []
    for version in (EXTENDED, VERSION):
        data = pack(version)
        trials.append(dict(pack=data, pin=sha256(checked(data)).hexdigest()))
    if root is not None:
        data = bank(root)
        trials.append(dict(pack=data, pin=sha256(checked(data)).hexdigest()))
    return json.dumps(trials, ensure_ascii=False, separators=(',', ':')).encode()
