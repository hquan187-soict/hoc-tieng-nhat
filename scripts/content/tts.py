"""Generate sentence-aligned Kyoko recordings locally on macOS."""
import hashlib
import json
import re
import subprocess
import sys
import wave
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory

RATE = 22050


def sentences(text):
    return re.split(r'(?<=[。！？])(?=[^。！？])', text)


def timeline(parts):
    frames = 0
    segments = []
    for text, count in parts:
        start = frames / RATE
        frames += count
        segments.append(dict(text=text, start=start, end=frames / RATE))
    return segments


def synthesize(text, path):
    if not text.strip() or path.suffix != '.m4a':
        raise ValueError('Expected Japanese text on stdin and output.m4a')
    if path.exists():
        raise FileExistsError(path)
    with TemporaryDirectory(dir=path.parent) as tmp:
        audio = Path(tmp) / 'speech.m4a'
        part = Path(tmp) / 'part.wav'
        joined = Path(tmp) / 'joined.wav'
        parts = []
        with wave.open(str(joined), 'wb') as out:
            out.setparams((1, 2, RATE, 0, 'NONE', ''))
            for line in sentences(text):
                subprocess.run(['say', '-v', 'Kyoko', '--data-format=LEI16@' + str(RATE),
                                '-o', str(part)], input=line, text=True, check=True, timeout=120)
                with wave.open(str(part)) as src:
                    frames = src.readframes(src.getnframes())
                    if not frames or src.getparams()[:3] != (1, 2, RATE):
                        raise ValueError('Invalid PCM')
                    parts.append((line, len(frames) // 2))
                    out.writeframes(frames)
                part.unlink()
        subprocess.run(['afconvert', '-f', 'm4af', '-d', 'aac', joined, audio], check=True, timeout=120)
        if audio.stat().st_size <= 100:
            raise ValueError('Empty audio')
        path.hardlink_to(audio)
        return timeline(parts)


def annotate(segments):
    lines = json.dumps([s['text'] for s in segments])
    output = subprocess.run(['swift', Path(__file__).with_name('furigana.swift')],
                            input=lines, text=True, capture_output=True, check=True)
    for segment, parts in zip(segments, output.stdout.splitlines(), strict=True):
        segment['ruby'] = json.loads(parts)


def regenerate(root):
    files = {p: json.loads(p.read_text()) for kind in ('listening', 'mock')
             for p in root.glob(f'*/{kind}/items.json')}
    jobs, refs = {}, []
    for path, rows in files.items():
        for row in rows:
            for item in row['questions'] if row['kind'] == 'mock' else [row]:
                if 'audio' not in item:
                    continue
                name = item['audio']['file']
                refs.append((item, name))
                if name == Path(name).name and (path.parent / name).is_file():
                    jobs[name] = (path.parent / name, item.get('transcript') or item['content'])

    with TemporaryDirectory(dir=root) as tmp:
        def generate(name):
            target = Path(tmp) / name
            segments = synthesize(jobs[name][1], target)
            return segments, hashlib.sha256(target.read_bytes()).hexdigest()

        with ThreadPoolExecutor(max_workers=4) as pool:
            results = dict(zip(jobs, pool.map(generate, jobs)))
        annotate([s for segments, _ in results.values() for s in segments])
        for item, name in refs:
            segments, digest = results[name]
            item['segments'] = segments
            item['audio'].update(sha256=digest, durationSeconds=segments[-1]['end'])
        for name, (path, _) in jobs.items():
            (Path(tmp) / name).replace(path)
        for path, rows in files.items():
            path.write_text(json.dumps(rows, ensure_ascii=False, indent=2) + '\n')
        print(len(jobs), 'recordings')


if __name__ == '__main__':
    if sys.argv[1:] == ['--regenerate']:
        regenerate(Path(__file__).resolve().parents[2] / 'content')
    else:
        synthesize(sys.stdin.read(), Path(sys.argv[1]))
