"""macOS local TTS. Read Japanese text from stdin and write a new AAC recording."""
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory


def synthesize(text, path):
    if not text.strip() or path.suffix != '.m4a':
        raise ValueError('Expected Japanese text on stdin and output.m4a')
    if path.exists():
        raise FileExistsError(path)
    with TemporaryDirectory(dir=path.parent) as tmp:
        audio = Path(tmp) / 'speech.m4a'
        subprocess.run(['say', '-v', 'Kyoko', '--file-format=m4af', '--data-format=aac', '-o', str(audio)], input=text, text=True, check=True, timeout=120)
        if audio.stat().st_size <= 100:
            raise ValueError('Empty audio')
        path.hardlink_to(audio)


if __name__ == '__main__':
    synthesize(sys.stdin.read(), Path(sys.argv[1]))
