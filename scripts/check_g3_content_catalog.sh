#!/bin/bash
# Run the candidate migration against a disposable, socket-only PostgreSQL 16.
set -euo pipefail
cd "$(dirname "$0")/.."
stage=$(mktemp -d /tmp/g3-e02-test.XXXXXX)
trap 'rm -rf "$stage"' EXIT

sed '/^PRAGMA /d' scripts/fixtures/g3-content-identity.sql > "$stage/baseline.sql"
cp scripts/fixtures/g3-content-catalog-migration.sql "$stage/migrate.sql"
cp scripts/test_g3_content_catalog.sql "$stage/verify.sql"
cat > "$stage/seed.sql" <<'SQL'
INSERT INTO source VALUES ('fixture-source', 'test-upstream', 'FIXTURE', 'Synthetic example');
INSERT INTO knowledge_item VALUES
    ('item-vocab', 'vocabulary'), ('item-kanji', 'kanji'), ('item-grammar', 'grammar');
INSERT INTO sense VALUES
    ('sense-vocab', 'item-vocab', 'meaning-a'),
    ('sense-kanji', 'item-kanji', 'meaning-b'),
    ('sense-grammar', 'item-grammar', 'meaning-c'),
    ('sense-merge-a', 'item-vocab', 'meaning-merge-a'),
    ('sense-merge-b', 'item-vocab', 'meaning-merge-b');
INSERT INTO memory_unit VALUES
    ('unit-vocab', 'sense-vocab', 'meaning'),
    ('unit-kanji', 'sense-kanji', 'reading'),
    ('unit-grammar', 'sense-grammar', 'usage'),
    ('unit-merge-a', 'sense-merge-a', 'meaning'),
    ('unit-merge-b', 'sense-merge-b', 'meaning');
INSERT INTO sense_revision VALUES
    ('revision-vocab-v1', 'sense-vocab', 'fixture-source', 'Vocabulary wording v1', 'approved'),
    ('revision-kanji-v1', 'sense-kanji', 'fixture-source', 'Kanji wording v1', 'approved'),
    ('revision-grammar-v1', 'sense-grammar', 'fixture-source', 'Grammar wording v1', 'approved'),
    ('revision-merge-a', 'sense-merge-a', 'fixture-source', 'Same label', 'approved'),
    ('revision-merge-b', 'sense-merge-b', 'fixture-source', 'Same label', 'approved');
INSERT INTO release_sense VALUES
    ('sense-vocab', 'revision-vocab-v1', 'active'),
    ('sense-kanji', 'revision-kanji-v1', 'active'),
    ('sense-grammar', 'revision-grammar-v1', 'active'),
    ('sense-merge-a', 'revision-merge-a', 'active'),
    ('sense-merge-b', 'revision-merge-b', 'active');
CREATE TABLE fixture_user_event (
    event_id text PRIMARY KEY, memory_unit_id text NOT NULL,
    content_version integer NOT NULL, payload jsonb NOT NULL
);
INSERT INTO fixture_user_event VALUES
    ('pending-1', 'unit-vocab', 1,
     '{"eventId":"pending-1","memoryUnitId":"unit-vocab","contentVersion":1}');
SQL

cp scripts/export_g3_content_fixture.sql "$stage/export.sql"
tar -C "$stage" -cf - baseline.sql seed.sql migrate.sql verify.sql export.sql |
docker run --pull=never --rm -i --network none --user postgres \
    --tmpfs /var/lib/postgresql/data --entrypoint bash postgres:16 -ceu '
    work=$(mktemp -d)
    tar -xf - --no-same-owner -C "$work"
    initdb -D "$work/db" --auth-local=trust --auth-host=reject --no-locale --encoding=UTF8 >/dev/null
    pg_ctl -D "$work/db" -l "$work/postgres.log" -o "-c listen_addresses= -k $work" -w start >/dev/null
    trap "pg_ctl -D \"$work/db\" -m fast -w stop >/dev/null" EXIT
    export PGHOST="$work"
    export PGDATABASE=postgres
    psql=(psql -X -v ON_ERROR_STOP=1)
    "${psql[@]}" -Atc "SHOW server_version" >&2
    createdb invalid_baseline
    createdb ddl_failure
    for db in postgres invalid_baseline ddl_failure; do
        "${psql[@]}" -q -d "$db" -f "$work/baseline.sql" -f "$work/seed.sql"
    done
    "${psql[@]}" -q -f "$work/migrate.sql" -f "$work/verify.sql" >&2

    "${psql[@]}" -q -d invalid_baseline -c "DELETE FROM release_sense WHERE sense_id = '\''sense-vocab'\''"
    if "${psql[@]}" -q -d invalid_baseline -f "$work/migrate.sql" >"$work/invalid.log" 2>&1; then
        echo "Invalid v1 catalog unexpectedly migrated" >&2
        exit 1
    fi
    grep -q "v1 memory unit has no released revision" "$work/invalid.log"
    test "$("${psql[@]}" -d invalid_baseline -Atc "SELECT to_regclass('\''content_release'\'') IS NULL AND (SELECT count(*) FROM memory_unit)=5")" = t
    echo "PASS C05 inconsistent v1 rejected without mutation" >&2

    "${psql[@]}" -q -d ddl_failure -c "CREATE TABLE revision_provenance (marker text)"
    if "${psql[@]}" -q -d ddl_failure -f "$work/migrate.sql" >"$work/failed.log" 2>&1; then
        echo "Conflicting DDL unexpectedly migrated" >&2
        exit 1
    fi
    grep -q "already exists" "$work/failed.log"
    test "$("${psql[@]}" -d ddl_failure -Atc "SELECT to_regclass('\''content_release'\'') IS NULL AND to_regclass('\''release_sense_version'\'') IS NULL AND (SELECT count(*) FROM release_sense)=5 AND (SELECT count(*) FROM fixture_user_event)=1")" = t
    echo "PASS C06 migration rolls back after a mid-DDL failure" >&2
    "${psql[@]}" -qAt -f "$work/export.sql"
' > "$stage/export.jsonl"

(
    read -r v1
    read -r v2
    read -r outbox
    if read -r unexpected; then
        echo "Unexpected extra export row" >&2
        exit 1
    fi
    printf '%s\n' "$v1" > "$stage/v1.json"
    printf '%s\n' "$v2" > "$stage/v2.json"
    printf '%s\n' "$outbox" > "$stage/outbox.json"
) < "$stage/export.jsonl"
cp "$stage/outbox.json" "$stage/outbox-before.json"
node scripts/check_g3_content_pack.mjs "$stage" > "$stage/web.txt"
swift scripts/check_g3_content_pack.swift "$stage" > "$stage/swift.txt"
diff -u "$stage/web.txt" "$stage/swift.txt"
cmp "$stage/outbox-before.json" "$stage/outbox.json"
cat "$stage/web.txt"
echo "PASS C08 JS/Swift readers agree and the outbox is unchanged after rollback"
ruby -ryaml -e '
    event = YAML.safe_load(File.read(ARGV.fetch(0))).dig("components", "schemas", "ReviewEvent")
    unit = event.fetch("properties").fetch("memoryUnitId")
    unless event.fetch("required").include?("memoryUnitId") &&
           unit.reject { |key, _| key == "description" } == { "type" => "string", "minLength" => 1 }
        abort "C10 needs a required, non-empty catalog string in OpenAPI"
    end
' docs/api-contract.yaml
python3 -E -B scripts/check_g3_catalog_journal.py "$stage"
