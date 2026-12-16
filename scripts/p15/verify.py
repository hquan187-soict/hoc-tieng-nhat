"""Local P15 fixtures only. The repository gate remains pnpm verify."""
import argparse
import os
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
STEPS = (
    ("scripts/p15/adr008_dry_run.py",),
    ("scripts/check_p15_joint.py",),
    ("scripts/check_p15_owner.py",),
    ("scripts/check_p15_owner.py", "--ios"),
    *(("scripts/p15/branches.py", mode) for mode in (
        "--web", "--ios", "--ios-revoked", "--ios-recall-modes", "--ios-offline-exercise",
    )),
)


def main():
    argparse.ArgumentParser(description=__doc__).parse_args()
    env = {key: os.environ[key] for key in ("HOME", "USER", "PATH", "TMPDIR", "LANG") if key in os.environ}
    env.update(CI="1", COREPACK_ENABLE_NETWORK="0", WRANGLER_SEND_METRICS="false")
    for index, step in enumerate(STEPS):
        label = " ".join(step)
        print(f"[{index + 1}/{len(STEPS)}] {label}", flush=True)
        try:
            code = subprocess.run([sys.executable, "-Bu", *step], cwd=ROOT, env=env).returncode
            if code < 0:
                code = 128 - code
        except KeyboardInterrupt:
            code = 130
        except OSError as error:
            print(error, file=sys.stderr)
            code = 1
        print(f"{'FAIL' if code else 'PASS'} exit={code} {label}", flush=True)
        if code:
            for remaining in STEPS[index + 1:]:
                print("NOT RUN", *remaining)
            return code
    return 0


if __name__ == "__main__":
    sys.exit(main())
