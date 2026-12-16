"""P15 only. Local Worker, disposable PostgreSQL, synthetic Auth and isolated UI."""
import argparse
import json
from pathlib import Path
import subprocess
import sys
from contextlib import contextmanager
from tempfile import TemporaryDirectory
from uuid import UUID, uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from check_p09_restore_http import (
    RETENTION_OWNER, RETENTION_SESSION, worker,
)
from drill_p09_backup import (
    ROOT, OWNER, OTHER, OUTSIDER, NEW_SESSION, OTHER_SESSION, OUTSIDER_SESSION,
    database, sql, sql_json, user_rows, owner_rows, capture,
)
from owner_rpc import upstream, check_policy

TESTS = {
    "ios": "testInvalidatedExamScoreAfterSync",
    "ios-revoked": "testRevokedSessionKeepsPendingReviewsAfterRelaunch",
    "ios-recall-modes": "testAssistedAndPassiveRecall",
    "ios-offline-exercise": "testOfflineExerciseSyncsExactlyOnceAfterRelaunch",
}


def devices():
    raw = subprocess.check_output(["xcrun", "simctl", "list", "devices", "--json"])
    return {d["udid"]: d["state"] for group in json.loads(raw)["devices"].values() for d in group}


@contextmanager
def simulator():
    cmd = ["xcrun", "simctl"]
    device = subprocess.check_output(cmd + ["create", "P15-" + uuid4().hex[:8],
        "com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro", "com.apple.CoreSimulator.SimRuntime.iOS-26-5"],
        text=True).strip()
    UUID(device)
    print("temporary iPhone 17 Pro iOS 26.5", device, flush=True)
    try:
        yield device
    finally:
        try:
            state = devices()[device]
            if state != "Shutdown":
                result = subprocess.run(cmd + ["shutdown", device], capture_output=True)
                if devices()[device] != "Shutdown":
                    raise RuntimeError(f"Shutdown unconfirmed: exit {result.returncode}")
            print("verified Shutdown", device)
        finally:
            subprocess.run(cmd + ["delete", device], check=True)
            assert device not in devices()
            print("deleted", device)


def ios_test(work, branch):
    name = TESTS[branch]
    log = work / "xcode.log"
    with simulator() as device, log.open("w") as output:
        result = subprocess.run(["xcodebuild", "-project", "apps/ios/HTN.xcodeproj", "-scheme", "HTN",
            "-destination", "id=" + device, "-derivedDataPath", str(work / "Derived"),
            "CODE_SIGNING_ALLOWED=NO", "-disableAutomaticPackageResolution", "-parallel-testing-enabled", "NO",
            "-only-testing:HTNUITests/OfflineUITests/" + name, "test"],
            cwd=work, stdout=output, stderr=subprocess.STDOUT, timeout=480)
    lines = log.read_text().splitlines()
    for line in lines:
        if "Test Case " in line or "error:" in line or "** TEST " in line:
            print(line.split("error:")[0][:180])
    result.check_returncode()
    assert sum("Test Case " in line and name in line and " passed (" in line for line in lines) == 1
    assert any("** TEST SUCCEEDED **" in line for line in lines)


def run(work, branch, peers=False):
    ios = branch != "web"
    revoked = branch == "ios-revoked"
    recall_modes = branch == "ios-recall-modes"
    offline_exercise = branch == "ios-offline-exercise"
    with database("web") as container:
        print("temporary DB", container, flush=True)
        sql(container, "GRANT DELETE ON auth.sessions TO postgres;", role="supabase_admin")
        sql(container, owner_rows(NEW_SESSION) + user_rows(OTHER, OTHER_SESSION))
        if not ios:
            sql(container, user_rows(RETENTION_OWNER, RETENTION_SESSION))
        sql(container, user_rows(OUTSIDER, OUTSIDER_SESSION) +
            f"UPDATE htn_private.account_access SET is_admin = true WHERE user_id = '{OUTSIDER}';")
        entries = json.loads((ROOT / "packages/content/fixtures/p06-exercises.json").read_text())
        if offline_exercise:
            example = entries[0]
            entries = [{**example, "relatedIds": [], "questions": [example["questions"][0]]}]
        elif recall_modes:
            example = entries[0]
            entries = [{**example, "id": "p09-ios-recall", "relatedIds": [],
                        "senses": [{**example["senses"][0], "id": "p09-ios-recall-sense", "unitId": "p09-ios-recall"}],
                        "questions": [
                            {"id": "ios-recall-review", "unitId": "p09-ios-recall", "kind": "jp-vn",
                             "prompt": "架空猫 nghĩa là gì?", "answers": ["meo"], "explanation": "Dữ liệu giả.",
                             "hints": ["Nghĩ về một con vật.", "Đáp án là meo."]},
                            {"id": "ios-recall-listen", "unitId": "p09-ios-recall", "kind": "listening",
                             "prompt": "Nghe từ giả.", "answers": ["meo"], "explanation": "Dữ liệu giả.",
                             "hints": ["Nghe thử.", "Đáp án là meo."], "audio": "かくうねこ",
                             "choices": ["meo", "chim"]},
                        ]}]
        elif ios:
            example = entries[0]
            entries = []
            for name, text, answer in (("bad", "架空猫", "sai rubric"), ("control", "架空鳥", "chim")):
                key = f"p09-ios-{name}"
                entries.append({**example, "id": key, "text": text, "relatedIds": [],
                                "senses": [{**example["senses"][0], "id": f"{key}-sense", "unitId": key}],
                                "questions": [{"id": key, "unitId": key, "kind": "jp-vn", "prompt": f"Cau gia {name}",
                                               "answers": [answer], "explanation": "Du lieu gia",
                                               "hints": ["Goi y mot", "Goi y hai"]}]})
        version = int(sql(container, f"SELECT htn_private.build_content_release({sql_json(entries)});"))
        sql(container, f"UPDATE htn_private.content_state SET active = {version}, generation = 1;")
        revision = f"p06-{version}-p09-ios-bad" if ios and not (revoked or recall_modes or offline_exercise) else None
        denied = [] if revoked else None
        tag = "p15-" + work.name
        worker_log = ROOT / "build" / f"p09-worker-{tag}.log"
        try:
            with upstream(container, revision, denied) as api, worker(work, api, tag, port=8787) as url:
                check_policy(url, version)
                if not ios:
                    from web_cases import web_test
                    return web_test(work, container, peers)
                ios_test(work, branch)
                if recall_modes:
                    return
                if offline_exercise:
                    state = capture(container)
                    assert len(state["review_event"]) == 1
                    assert len(state["review_journal"]) == 1
                    log = worker_log.read_text()
                    assert log.count("GET /api/v1/sync/pull 200") >= 3, "expected successful manual Pull after both logins"
                    assert log.count("POST /api/v1/sync/push 200") == 1, "expected exactly one successful Push"
                    print("PASS two logins and manual resync keep one stored review, one journal entry and one Push")
                    return
                state = capture(container)
                if revoked:
                    assert len(denied) == len(state["review_event"]) == 2
                    assert {row["id"]: row["body"] for row in state["review_event"]} == {
                        event["eventId"]: event for event in denied
                    }
                    print("PASS iOS reauthenticated and committed the exact two denied reviews once")
                    return
                events = {row["body"]["memoryUnitId"]: row["body"] for row in state["review_event"]}
                assert len(state["review_event"]) == 2
                assert events["p09-ios-bad"]["outcome"] == "incorrect"
                assert events["p09-ios-control"]["outcome"] == "correct_independent"
                markers = state["review_invalidation"]
                assert len(markers) == 1 and markers[0]["target_event_id"] == events["p09-ios-bad"]["eventId"]
                assert markers[0]["reason"] == "content_error"
                print("PASS iOS fixture retains both original events and exactly one content_error marker")
        finally:
            worker_log.unlink(missing_ok=True)


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Assertions required")
    parser = argparse.ArgumentParser()
    modes = parser.add_mutually_exclusive_group(required=True)
    for branch in ["web", *TESTS]:
        modes.add_argument("--" + branch, dest="branch", action="store_const", const=branch)
    args = parser.parse_args()
    (ROOT / "build").mkdir(exist_ok=True)
    if args.branch == "web":
        with TemporaryDirectory(prefix="p15-peers-", dir=ROOT / "build") as path:
            run(Path(path), "web", peers=True)
    with TemporaryDirectory(prefix="p15-check-", dir=ROOT / "build") as path:
        work = Path(path)
        if args.branch != "web":
            subprocess.run(["tar", "-xf", "-", "-C", work], check=True, input=subprocess.check_output(
                ["git", "archive", "HEAD", "apps/ios"], cwd=ROOT))
        run(work, args.branch)
    print("PASS", args.branch, "temporary workspace and DB closed")
