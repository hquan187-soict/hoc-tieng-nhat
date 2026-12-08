#!/usr/bin/env python3
"""Regenerate the committed P11 listening fixtures with pyopenjtalk-plus 0.4.1.post10."""
import hashlib
import json
from pathlib import Path
import wave

import pyopenjtalk

ROOT = Path(__file__).resolve().parents[1] / "apps/ios/HTN/OfflineFixture/P11"


def main():
    clips = []
    for track in json.loads((ROOT / "listening.json").read_text())["tracks"]:
        samples, sample_rate = pyopenjtalk.tts(track["japanese"])
        path = ROOT / (track["id"] + ".wav")
        with wave.open(str(path), "wb") as stream:
            stream.setparams((1, 2, sample_rate, 0, "NONE", "not compressed"))
            stream.writeframes(samples.clip(-32768, 32767).astype("<i2").tobytes())
        data = path.read_bytes()
        clips.append({
            "id": track["id"],
            "language": "ja-JP",
            "label": track["level"] + " · " + track["id"],
            "bytes": len(data),
            "sha256": hashlib.sha256(data).hexdigest(),
        })
    manifest = {"schemaVersion": 1, "id": "p11-listening-v1", "title": "Mẫu nghe tổng hợp P11", "clips": clips}
    (ROOT / "audio.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")


if __name__ == "__main__":
    main()
