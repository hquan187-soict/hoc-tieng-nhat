BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT plan(42);

INSERT INTO auth.users (id) VALUES
    ('10000000-0000-4000-8000-000000000001'),
    ('10000000-0000-4000-8000-000000000002');
INSERT INTO htn_private.account_access(user_id)
SELECT id FROM auth.users WHERE id IN ('10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002');
INSERT INTO auth.sessions(id, user_id) VALUES
    ('11000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001'),
    ('11000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000002');

CREATE FUNCTION pg_temp.fixture_event(i integer, seq integer, at_value text DEFAULT '2026-01-01T00:00:00Z')
RETURNS jsonb LANGUAGE sql AS $$
    SELECT jsonb_build_object('schemaVersion', 1, 'eventId',
        '20000000-0000-4000-8000-' || lpad(i::text, 12, '0'),
        'type', 'review.completed', 'memoryUnitId', 'fixture-unit', 'deviceSequence', seq,
        'occurredAt', at_value, 'schedulerConfigId', '20000000-0000-4000-8000-100000000001',
        'contentVersion', 1, 'outcome', 'correct_independent', 'rating', 3)
$$;

SELECT ok(NOT has_function_privilege('anon', 'public.htn_sync_push(uuid,uuid,jsonb)', 'EXECUTE'), 'Anonymous Push is blocked');
SELECT ok(NOT has_function_privilege('anon', 'public.htn_sync_read(uuid,boolean)', 'EXECUTE'), 'Anonymous Pull is blocked');
SELECT ok(NOT has_table_privilege('authenticated', 'public.review_event', 'INSERT, UPDATE, DELETE'), 'No direct event writes');

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"iss":"http://127.0.0.1:54321/auth/v1","aud":"authenticated","sub":"10000000-0000-4000-8000-000000000002","session_id":"11000000-0000-4000-8000-000000000002","role":"authenticated"}';
SELECT is(public.htn_sync_read(NULL, false),
    '{"schemaVersion":1,"fromCursor":null,"nextCursor":null,"changes":[],"hasMore":false}'::jsonb,
    'An active account with no history receives an empty Pull');
SELECT is(public.htn_sync_read(NULL, true),
    '{"schemaVersion":1,"cursor":null,"changes":[]}'::jsonb,
    'An active account with no history receives an empty snapshot');
SET LOCAL request.jwt.claims = '{"iss":"http://127.0.0.1:54321/auth/v1","aud":"authenticated","sub":"10000000-0000-4000-8000-000000000001","session_id":"11000000-0000-4000-8000-000000000001","role":"authenticated"}';
SELECT is(
    public.htn_sync_push('30000000-0000-4000-8000-000000000001', gen_random_uuid(), jsonb_build_array(pg_temp.fixture_event(1, 1)))->'accepted',
    '["20000000-0000-4000-8000-000000000001"]'::jsonb, 'First event is accepted');
SELECT is(
    public.htn_sync_push('30000000-0000-4000-8000-000000000001', gen_random_uuid(), jsonb_build_array(pg_temp.fixture_event(1, 1)))->'duplicates',
    '["20000000-0000-4000-8000-000000000001"]'::jsonb, 'Lost ACK retry is idempotent');
SELECT is((SELECT count(*) FROM public.review_journal), 1::bigint, 'Retry did not append a second journal entry');
SELECT is(
    public.htn_sync_push('30000000-0000-4000-8000-000000000001', gen_random_uuid(),
        jsonb_build_array(pg_temp.fixture_event(1, 1) || '{"rating":4}'))->'rejected'->0->>'code',
    'CONFLICT', 'Event ID reused with a changed body is rejected');
SELECT is(
    public.htn_sync_push('30000000-0000-4000-8000-000000000001', gen_random_uuid(),
        jsonb_build_array(pg_temp.fixture_event(2, 1)))->'rejected'->0->>'code',
    'CONFLICT', 'Reused sequence on the same device is rejected');
SELECT throws_ok(
    $$SELECT public.htn_sync_push('30000000-0000-4000-8000-000000000001', gen_random_uuid(),
        jsonb_build_array(pg_temp.fixture_event(2, 2), pg_temp.fixture_event(2, 3)))$$,
    '22023', NULL, 'Repeated ID is rejected before processing the batch');
SELECT is(
    public.htn_sync_push('30000000-0000-4000-8000-000000000001', gen_random_uuid(),
        jsonb_build_array(pg_temp.fixture_event(2, 2) || '{"memoryUnitId":"not-in-release"}'))->'rejected'->0->>'code',
    'INVALID_EVENT', 'Unknown catalog unit cannot be recorded');
SELECT is(
    public.htn_sync_push('30000000-0000-4000-8000-000000000001', gen_random_uuid(),
        jsonb_build_array(pg_temp.fixture_event(2, 2) || '{"schemaVersion":2}'))->'rejected'->0->>'code',
    'UNSUPPORTED_VERSION', 'Unknown event version is rejected');
SELECT is(
    public.htn_sync_push('30000000-0000-4000-8000-000000000001', gen_random_uuid(),
        jsonb_build_array(pg_temp.fixture_event(2, 2) || '{"deviceSequence":2.5}'))->'rejected'->0->>'code',
    'INVALID_EVENT', 'A fractional device sequence is rejected');
SELECT is(
    public.htn_sync_push('30000000-0000-4000-8000-000000000002', gen_random_uuid(),
        jsonb_build_array(pg_temp.fixture_event(3, 1, '2999-01-01T00:00:00Z')
            || '{"memoryUnitId":"fixture-unit-v2","contentVersion":2.0,"deviceSequence":1.0,"hintLevel":0.0}'))->'accepted',
    '["20000000-0000-4000-8000-000000000003"]'::jsonb, 'Second device can use integer-valued JSON numbers');
SELECT is(public.htn_sync_read(NULL, false)->'changes'->1->'change'->>'clockSkew', 'future', 'Future clock is flagged without dropping the event');
SELECT is(public.htn_sync_read(NULL, false)->'changes'->0->'change'->'event'->>'memoryUnitId', 'fixture-unit', 'Pull retains the exact catalog ID');
SELECT is(public.htn_sync_read(NULL, true)->'changes'->1->'change'->'event'->>'memoryUnitId',
    'fixture-unit-v2', 'Snapshot retains the version 2 ID without changing version 1');
SELECT is(public.htn_sync_read(NULL, false)->'changes'->1->>'previousCursor',
    public.htn_sync_read(NULL, false)->'changes'->0->>'cursor', 'Journal entries link in commit order');

RESET ROLE;
SELECT set_config('htn.test.first_cursor', (SELECT cursor::text FROM public.review_journal WHERE position = 1), true);
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"iss":"http://127.0.0.1:54321/auth/v1","aud":"authenticated","sub":"10000000-0000-4000-8000-000000000002","session_id":"11000000-0000-4000-8000-000000000002","role":"authenticated"}';
SELECT is((SELECT count(*) FROM public.review_event), 0::bigint, 'RLS hides another user’s events');
SELECT is((SELECT count(*) FROM public.sync_device), 0::bigint, 'RLS hides another user’s devices');
SELECT is((SELECT count(*) FROM public.review_journal), 0::bigint, 'RLS hides another user’s journal');
SELECT is(public.htn_sync_read(current_setting('htn.test.first_cursor')::uuid, false)->>'code', 'INVALID_CURSOR', 'Foreign cursor cannot be read');
SELECT throws_ok(
    $$SELECT public.htn_sync_push('30000000-0000-4000-8000-000000000001', gen_random_uuid(), jsonb_build_array(pg_temp.fixture_event(4, 2)))$$,
    '42501', NULL, 'Another user cannot reuse a registered device');

RESET ROLE;
UPDATE public.review_journal SET recorded_at = now() - interval '31 days' WHERE position = 1;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"iss":"http://127.0.0.1:54321/auth/v1","aud":"authenticated","sub":"10000000-0000-4000-8000-000000000001","session_id":"11000000-0000-4000-8000-000000000001","role":"authenticated"}';
SELECT is(public.htn_sync_read(current_setting('htn.test.first_cursor')::uuid, false)->>'code', 'CURSOR_EXPIRED', 'An expired cursor requires snapshot');
SELECT is(
    public.htn_sync_read((public.htn_sync_read(NULL, true)->>'cursor')::uuid, false)->'changes',
    '[]'::jsonb, 'Snapshot cursor resumes at the consistent tail');

SELECT is(public.htn_sync_push('30000000-0000-4000-8000-000000000001', gen_random_uuid(),
    jsonb_build_array(pg_temp.fixture_event(41, 41, '2016-12-31T23:59:60Z')))->'rejected'->0->>'code',
    'INVALID_EVENT', 'New reviews require a normal second');
SELECT is(public.htn_sync_push('30000000-0000-4000-8000-000000000001', gen_random_uuid(),
    jsonb_build_array(pg_temp.fixture_event(42, 42, '2026-01-01T00:00:00.123999+05:45')))->'accepted',
    '["20000000-0000-4000-8000-000000000042"]'::jsonb, 'Valid fractional offset remains accepted');

RESET ROLE;
INSERT INTO public.review_journal(owner_id, position, recorded_at, change)
SELECT a.owner_id, g.position, now() - interval '31 days', a.change
FROM (SELECT owner_id, change FROM public.review_journal
      WHERE owner_id = '10000000-0000-4000-8000-000000000001' AND position = 1) a
CROSS JOIN generate_series(4, 2001) g(position);
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"iss":"http://127.0.0.1:54321/auth/v1","aud":"authenticated","sub":"10000000-0000-4000-8000-000000000001","session_id":"11000000-0000-4000-8000-000000000001","role":"authenticated"}';
SELECT is(public.htn_sync_read(NULL, true)->>'code', 'SNAPSHOT_UNAVAILABLE', 'Large journals remain bounded on the snapshot path');
CREATE TEMP TABLE recovered_pages ON COMMIT DROP AS
WITH RECURSIVE pages(page) AS (
    SELECT public.htn_sync_read(current_setting('htn.test.first_cursor')::uuid, false, true)
    UNION ALL
    SELECT public.htn_sync_read((page->>'nextCursor')::uuid, false, true)
    FROM pages WHERE (page->>'hasMore')::boolean
) SELECT page FROM pages;
SELECT is((SELECT sum(jsonb_array_length(page->'changes')) FROM recovered_pages), 2000::bigint,
    'All retained pages after the aged cursor are readable');
SELECT is((SELECT page->>'nextCursor' FROM recovered_pages WHERE NOT (page->>'hasMore')::boolean),
    (SELECT cursor::text FROM public.review_journal ORDER BY position DESC LIMIT 1), 'Retained pages reach the owner tail');
SELECT ok(NOT has_function_privilege('anon', 'public.htn_sync_read(uuid,boolean,boolean)', 'EXECUTE'),
    'Anonymous retained Pull is blocked');
SET LOCAL request.jwt.claims = '{"iss":"http://127.0.0.1:54321/auth/v1","aud":"authenticated","sub":"10000000-0000-4000-8000-000000000002","session_id":"11000000-0000-4000-8000-000000000002","role":"authenticated"}';
SELECT is(public.htn_sync_read(current_setting('htn.test.first_cursor')::uuid, false, true)->>'code',
    'INVALID_CURSOR', 'Retained Pull remains owner-scoped');

RESET ROLE;
DELETE FROM auth.sessions WHERE id = '11000000-0000-4000-8000-000000000001';
INSERT INTO auth.sessions(id, user_id) VALUES
    ('11000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000001');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"iss":"http://127.0.0.1:54321/auth/v1","aud":"authenticated","sub":"10000000-0000-4000-8000-000000000001","session_id":"11000000-0000-4000-8000-000000000001","role":"authenticated"}';
SELECT throws_ok(
    $$SELECT public.htn_sync_push('30000000-0000-4000-8000-000000000001', gen_random_uuid(), jsonb_build_array(pg_temp.fixture_event(1, 1)))$$,
    '42501', 'Account inaccessible', 'A closed session cannot send its queued review');
SELECT is((SELECT count(*) FROM public.review_event), 0::bigint, 'A closed session cannot read its old event rows');
SELECT throws_ok($$SELECT public.htn_sync_read(NULL, false)$$,
    '42501', 'Account inaccessible', 'A closed session cannot request Pull from the beginning');
SELECT throws_ok($$SELECT public.htn_sync_read(NULL, false, true)$$,
    '42501', 'Account inaccessible', 'A closed session cannot request retained Pull');
SELECT throws_ok($$SELECT public.htn_sync_read(NULL, true)$$,
    '42501', 'Account inaccessible', 'A closed session cannot request a snapshot');
SELECT throws_ok($$SELECT public.htn_sync_read(current_setting('htn.test.first_cursor')::uuid, false)$$,
    '42501', 'Account inaccessible', 'A closed session is denied before cursor lookup');
SET LOCAL request.jwt.claims = '{"iss":"http://127.0.0.1:54321/auth/v1","aud":"authenticated","sub":"10000000-0000-4000-8000-000000000001","session_id":"11000000-0000-4000-8000-000000000003","role":"authenticated"}';
SELECT ok(jsonb_array_length(public.htn_sync_read(NULL, false)->'changes') > 0,
    'A different active session for the same owner can still Pull history');
SELECT is(
    public.htn_sync_push('30000000-0000-4000-8000-000000000001', gen_random_uuid(), jsonb_build_array(pg_temp.fixture_event(1, 1)))->'duplicates',
    '["20000000-0000-4000-8000-000000000001"]'::jsonb, 'A new session for A acknowledges the original review as duplicate');
SELECT is((SELECT count(*) FROM public.review_event WHERE id = '20000000-0000-4000-8000-000000000001'),
    1::bigint, 'Reauthentication and retry keep exactly one original event');

SELECT * FROM finish();
ROLLBACK;
