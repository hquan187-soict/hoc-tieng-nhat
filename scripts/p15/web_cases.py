"""Construct a separate P15 Playwright suite from pinned P09 assertions, in a disposable checkout."""
from hashlib import sha256
import json
import os
import subprocess

from check_p09_restore_http import FIXTURE_BEARER, RETENTION_OWNER, fixture_bearer
from drill_p09_backup import (
    ROOT, OWNER, OTHER, OTHER_DEVICE, OTHER_SESSION, OUTSIDER, OUTSIDER_SESSION,
    claims, event, push, sql,
)

SOURCE = "a59f90e0ef24f7e2f40e5fa02a79cbbac97735181011c20fe43480a8886fcbe4"


def owner_cases(original):
    assert sha256(original).hexdigest() == SOURCE, "Reconcile the browser assertions before changing the pin"
    source = original.decode()
    # Both peers now study as the sole owner. Start this scenario in its own empty DB.
    start = source.index("test('E12-04")
    end = source.index("test('E12-05")
    peers = source[start:end].replace("serverState(other)", "serverState(owner)").replace(
        "signIn(peer, other)", "signIn(peer, owner)").replace("browserState(peer, other)", "browserState(peer, owner)")
    source = source[:start] + peers + source[end:]
    # The preceding logout can rotate the session. Use the current login for direct reads.
    source = source.replace("  const readPack = async (version?: number) => {", """  await page.goto('/')
  const session = await (await signIn(page)).json()
  const headers = { Authorization: 'Bearer ' + session.accessToken }
  const readPack = async (version?: number) => {""")
    for suffix in ("' + (version ? '/' + version : '')", "/' + version", "'"):
        call = "page.request.get(origin + '/api/v1/content" + suffix
        assert source.count(call + ")") == 1
        source = source.replace(call + ")", call + ", { headers })")
    assert source.count("\ntest('") == 10
    return source


def prepare_web(work):
    # No files from a developer's local Vite environment. Dependencies are already installed.
    subprocess.run(["tar", "-xf", "-", "-C", work], check=True, input=subprocess.check_output([
        "git", "archive", "HEAD", "apps/web", "apps/ios/HTN/OfflineFixture", "packages", "tsconfig.base.json", "package.json", "pnpm-workspace.yaml",
    ], cwd=ROOT))
    for directory in ("", "apps/web", "packages/content", "packages/fsrs", "packages/contracts"):
        src = ROOT / directory / "node_modules"
        subprocess.run(["cp", "-cR", src, work / directory / "node_modules"], check=True)
    web = work / "apps/web"
    suite = web / "e2e/owner-p15.browser.ts"
    suite.write_text(owner_cases((web / "e2e/worker-sync.browser.ts").read_bytes()))
    print("P15 browser suite", sha256(suite.read_bytes()).hexdigest(), flush=True)
    config = web / "p15.config.ts"
    config.write_text("""import config from './playwright.config'
export default { ...config,
  webServer: { ...config.webServer, command: 'node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5173 --strictPort' },
  testMatch: '**/owner-p15.browser.ts', retries: 0, reporter: 'list' }
""")
    return web


def web_test(work, container, peers):
    web = prepare_web(work)
    if not peers:
        # Give the secondary sync account a real journal without reading the private pack.
        item = event(1, OTHER)
        assert json.loads(sql(container, claims(push(item, OTHER_DEVICE), OTHER, OTHER_SESSION)))["accepted"] == [item["eventId"]]
    env = {**os.environ, "HTN_P09_WEB_DB": container, "HTN_P09_WEB_OWNER": OWNER,
           "HTN_P09_WEB_OTHER": OTHER, "HTN_P09_WEB_TOKEN": FIXTURE_BEARER.removeprefix("Bearer "),
           "HTN_P09_RETENTION_OWNER": RETENTION_OWNER,
           "HTN_P09_CONTENT_ADMIN": fixture_bearer(OUTSIDER, OUTSIDER_SESSION)}
    result = subprocess.run(['node', 'node_modules/@playwright/test/cli.js', "test", "-c", "p15.config.ts",
        "--trace=off", "--grep" if peers else "--grep-invert", "E12-04"],
        cwd=web, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=450)
    for line in result.stdout.splitlines():
        if any(marker in line for marker in ("✓", "✘", " passed (", " failed", "Error:", "Locator:", "waiting for", "ErrorContext", "Expected:", "Received:")):
            if not any(x in line.lower() for x in ("authorization", "token", "bearer", "fixture.", "password")):
                print(line[:200])
    result.check_returncode()
    assert f"{1 if peers else 9} passed (" in result.stdout
