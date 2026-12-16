"""macOS local TTS. Read Japanese text from stdin and write a new AIFF."""
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory


def synthesize(text, path):
    if not text.strip() or path.suffix != '.aiff':
        raise ValueError('Expected Japanese text on stdin and output.aiff')
    if path.exists():
        raise FileExistsError(path)
    with TemporaryDirectory(dir=path.parent) as tmp:
        audio = Path(tmp) / 'speech.aiff'
        subprocess.run(['say', '-v', 'Kyoko', '-o', str(audio)], input=text, text=True, check=True, timeout=120)
        if audio.stat().st_size <= 100:
            raise ValueError('Empty audio')
        path.hardlink_to(audio)


if __name__ == '__main__':
    synthesize(sys.stdin.read(), Path(sys.argv[1]))
