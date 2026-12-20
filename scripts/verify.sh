#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."

pnpm check
pnpm lint
pnpm test
pnpm content:test
pnpm content:stats
python3 scripts/test_g3_content_identity.py
python3 scripts/test_g3_sync_contract.py
bash scripts/check_g3_content_catalog.sh
uv run --offline --no-project --with fsrs==6.3.3 --with typing-extensions==4.16.0 \
    python -B -m unittest discover -s scripts/sync_tests
swift test --package-path apps/ios/Packages/HTNCore --scratch-path build/swift
bash scripts/verify_ios_ui.sh

mkdir -p build
database_workdir=$(mktemp -d "$PWD/build/htn-verify-XXXXXX")
supabase=(pnpm exec supabase --workdir "$database_workdir")
cleanup() {
    local status=$?
    trap - EXIT
    if "${supabase[@]}" stop --no-backup >/dev/null; then
        rm -r -- "$database_workdir"
    else
        echo "Failed to stop the disposable local Supabase database in $database_workdir" >&2
        exit 1
    fi
    exit "$status"
}
trap cleanup EXIT

mkdir "$database_workdir/supabase"
cp -R supabase/migrations supabase/tests supabase/seed.sql "$database_workdir/supabase/"
sed -e "s/\"hoc-tieng-nhat\"/\"${database_workdir##*/}\"/" -e 's/54322/55422/' \
    supabase/config.jsonc > "$database_workdir/supabase/config.jsonc"
"${supabase[@]}" db start >/dev/null
"${supabase[@]}" db reset >/dev/null
"${supabase[@]}" test db
bash scripts/check_sync_concurrency.sh "supabase_db_${database_workdir##*/}"

pnpm build
HTN_E2E_DB_CONTAINER="supabase_db_${database_workdir##*/}" pnpm --filter @htn/web test:e2e
python3 -B scripts/check_p09_restore_http.py
python3 -B scripts/check_p09_restore_http.py --web
python3 -B scripts/check_p09_restore_http.py --legacy
python3 -B scripts/check_p09_restore_http.py --ios
python3 -B scripts/check_p09_restore_http.py --ios-revoked
python3 -B scripts/check_p09_restore_http.py --ios-retention
python3 -B scripts/check_p09_restore_http.py --ios-recall-modes
python3 -B scripts/check_p09_restore_http.py --ios-undo
python3 -B scripts/check_p09_restore_http.py --ios-offline-exercise
if [[ -d content ]]; then
    python3 -Bu scripts/release_local.py --test
else
    echo "Private catalog not installed. Testing CMS v2 with synthetic content."
    python3 -Bu scripts/check_p14_worker_v2.py
fi
python3 -B scripts/p15/test_backup.py
