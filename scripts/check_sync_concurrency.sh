#!/bin/bash
set -euo pipefail

# This script only runs against the disposable database started by verify.sh.
case "${1:-}" in
    supabase_db_htn-verify-*) ;;
    *) echo 'Expected the disposable Supabase verification container' >&2; exit 1 ;;
esac
psql=(docker exec -i "$1" psql -qXAt -v ON_ERROR_STOP=1 -U postgres -d postgres)
owner=40000000-0000-4000-8000-000000000001
session=40000000-0000-4000-8000-000000000002
"${psql[@]}" -v owner="$owner" -v session="$session" <<'SQL'
INSERT INTO auth.users(id) VALUES (:'owner'::uuid);
INSERT INTO htn_private.account_access(user_id) VALUES (:'owner'::uuid);
INSERT INTO auth.sessions(id, user_id) VALUES (:'session'::uuid, :'owner'::uuid);
SQL

push() {
    local device=$1
    local event_id=$2
    "${psql[@]}" -v owner="$owner" -v session="$session" -v device="$device" -v event_id="$event_id" <<'SQL'
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', jsonb_build_object('iss', 'http://127.0.0.1:54321/auth/v1', 'aud', 'authenticated',
    'sub', :'owner', 'role', 'authenticated', 'session_id', :'session')::text, true);
SELECT public.htn_sync_push(:'device'::uuid, gen_random_uuid(), jsonb_build_array(jsonb_build_object(
    'schemaVersion', 1, 'eventId', :'event_id', 'type', 'review.completed', 'memoryUnitId', 'fixture-unit',
    'deviceSequence', 1, 'occurredAt', '2026-01-01T00:00:00Z',
    'schedulerConfigId', '40000000-0000-4000-8000-000000000004', 'contentVersion', 1,
    'outcome', 'correct_independent')));
SELECT pg_sleep(0.2);
COMMIT;
SQL
}

push 40000000-0000-4000-8000-000000000011 40000000-0000-4000-8000-000000000021 >/dev/null &
first=$!
push 40000000-0000-4000-8000-000000000012 40000000-0000-4000-8000-000000000022 >/dev/null &
second=$!
failed=0
wait "$first" || failed=1
wait "$second" || failed=1
test "$failed" -eq 0

result=$("${psql[@]}" -v owner="$owner" <<'SQL'
SELECT (SELECT count(DISTINCT device_id) = 2
           AND array_agg(id ORDER BY id) = ARRAY[
               '40000000-0000-4000-8000-000000000021'::uuid,
               '40000000-0000-4000-8000-000000000022'::uuid]
        FROM public.review_event WHERE owner_id = :'owner'::uuid)
   AND array_agg(position ORDER BY position) = ARRAY[1, 2]::bigint[]
FROM public.review_journal
WHERE owner_id = :'owner'::uuid
GROUP BY owner_id;
SQL
)
test "$result" = t
echo 'PASS P02 two concurrent devices retain both reviews and allocate ordered journal positions'
