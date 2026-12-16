"""Run with python3 -B scripts/p15/test_verify.py. Only dummy children exist in the test tree."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

ROOT = Path(__file__).resolve().parents[2]
EXPECTED = [
    "scripts/p15/adr008_dry_run.py",
    "scripts/check_p15_joint.py",
    "scripts/check_p15_owner.py",
    "scripts/check_p15_owner.py --ios",
    "scripts/p15/branches.py --web",
    "scripts/p15/branches.py --ios",
    "scripts/p15/branches.py --ios-revoked",
    "scripts/p15/branches.py --ios-recall-modes",
    "scripts/p15/branches.py --ios-offline-exercise",
]
CHILD = """
from pathlib import Path
import os, sys, tempfile
assert __debug__ and 'FAKE_PARENT_SETTING' not in os.environ
label = ' '.join([str(Path(sys.argv[0]).resolve().relative_to(Path.cwd())), *sys.argv[1:]])
with tempfile.TemporaryDirectory(dir='.', prefix='owned-') as tmp:
    Path(tmp, 'probe').touch()
    with open('calls', 'a') as log:
        print(label, file=log)
    if label == Path('stop').read_text():
        sys.exit(23)
"""


class VerifyP15(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        for step in EXPECTED:
            child = self.root / step.split()[0]
            child.parent.mkdir(exist_ok=True, parents=True)
            child.write_text(CHILD)
        shutil.copy(ROOT / "scripts/p15/verify.py", self.root / "scripts/p15")
        (self.root / "keep").write_text("unrelated")

    def launch(self, *args, fail=""):
        (self.root / "stop").write_text(fail)
        result = subprocess.run([sys.executable, "-Bu", "scripts/p15/verify.py", *args],
                                cwd=self.root, capture_output=True, text=True,
                                env={"FAKE_PARENT_SETTING": "dummy"})
        self.assertEqual(list(self.root.glob("owned-*")), [])
        self.assertEqual((self.root / "keep").read_text(), "unrelated")
        return result

    def test_commands(self):
        scripts = json.loads((ROOT / "package.json").read_text())["scripts"]
        self.assertEqual(scripts["verify"], "bash scripts/verify.sh")
        self.assertEqual(scripts["verify:p15"], "python3 -Bu scripts/p15/verify.py")

    def test_success(self):
        result = self.launch()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.root / "calls").read_text().splitlines(), EXPECTED)
        self.assertEqual(result.stdout.count("PASS exit=0"), len(EXPECTED))
        self.assertNotIn("NOT RUN", result.stdout)

    def test_failure_stops_and_reports_remaining(self):
        result = self.launch(fail=EXPECTED[4])
        self.assertEqual(result.returncode, 23, result.stderr)
        self.assertEqual((self.root / "calls").read_text().splitlines(), EXPECTED[:5])
        self.assertIn("FAIL exit=23 " + EXPECTED[4], result.stdout)
        self.assertEqual([line for line in result.stdout.splitlines() if line.startswith("NOT RUN")],
                         ["NOT RUN " + step for step in EXPECTED[5:]])

    def test_last_failure_is_not_success(self):
        result = self.launch(fail=EXPECTED[-1])
        self.assertEqual(result.returncode, 23, result.stderr)
        self.assertEqual((self.root / "calls").read_text().splitlines(), EXPECTED)
        self.assertIn("FAIL exit=23 " + EXPECTED[-1], result.stdout)
        self.assertNotIn("NOT RUN", result.stdout)

    def test_no_partial_mode(self):
        self.assertEqual(self.launch("--web").returncode, 2)
        self.assertFalse((self.root / "calls").exists())


if __name__ == "__main__":
    unittest.main()
