#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."

pnpm check
pnpm lint
pnpm test
python3 scripts/test_g3_content_identity.py
python3 scripts/test_g3_sync_contract.py
bash scripts/check_g3_content_catalog.sh
swift test --package-path apps/ios/Packages/HTNCore --scratch-path build/swift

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

pnpm build
