BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT plan(32);

INSERT INTO auth.users(id) VALUES ('61000000-0000-4000-8000-000000000001'), ('61000000-0000-4000-8000-000000000002');
INSERT INTO auth.sessions(id, user_id) VALUES
    ('62000000-0000-4000-8000-000000000001', '61000000-0000-4000-8000-000000000001'),
    ('62000000-0000-4000-8000-000000000002', '61000000-0000-4000-8000-000000000002');
INSERT INTO htn_private.account_access(user_id, is_admin) VALUES
    ('61000000-0000-4000-8000-000000000001', false), ('61000000-0000-4000-8000-000000000002', true);

CREATE FUNCTION pg_temp.memory_event(i integer, seq integer, at_time text, config uuid, meta jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE sql AS $$
    SELECT jsonb_build_object('schemaVersion', 1, 'eventId', '63000000-0000-4000-8000-' || lpad(i::text, 12, '0'),
        'type', 'review.completed', 'memoryUnitId', 'fixture-unit', 'deviceSequence', seq,
        'occurredAt', at_time, 'schedulerConfigId', config, 'contentVersion', 2,
        'outcome', 'correct_independent', 'rating', 3, 'mode', 'recall') || meta
$$;

SELECT ok(NOT has_function_privilege('anon', 'public.htn_memory_undo(uuid)', 'EXECUTE'), 'Anonymous Undo access is denied');
SELECT ok(NOT has_table_privilege('authenticated', 'public.review_invalidation', 'INSERT'), 'Invalidations only append through authorized RPCs');

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"iss":"http://127.0.0.1:54321/auth/v1","aud":"authenticated","sub":"61000000-0000-4000-8000-000000000001","session_id":"62000000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal1"}';

SELECT is(public.htn_memory_configure('64000000-0000-4000-8000-000000000001', .85)->'retention', '0.85'::jsonb,
    'Owner can configure next reviews');
SELECT is(public.htn_memory_configure('64000000-0000-4000-8000-000000000001', .85)->'retention', '0.85'::jsonb,
    'Configuration retry is idempotent');
SELECT is(public.htn_memory_configure('64000000-0000-4000-8000-000000000001', .9)->>'code', 'CONFIG_CONFLICT',
    'Previously issued configurations are immutable');
SELECT is((SELECT count(*) FROM public.review_journal WHERE change->>'type' = 'scheduler.configured'), 1::bigint,
    'Configuration and journal were recorded once');

SELECT is(public.htn_sync_push('65000000-0000-4000-8000-000000000001', gen_random_uuid(), jsonb_build_array(
    pg_temp.memory_event(1, 1, '2026-01-01T00:00:00Z', '64000000-0000-4000-8000-000000000001', '{"questionRevisionId":"bad-q-v1"}'),
    pg_temp.memory_event(2, 2, '2026-01-02T00:00:00Z', '64000000-0000-4000-8000-000000000001'),
    pg_temp.memory_event(3, 3, '2026-01-03T00:00:00Z', '64000000-0000-4000-8000-000000000001', '{"mode":"recognition"}')
))->'accepted', '["63000000-0000-4000-8000-000000000001","63000000-0000-4000-8000-000000000002","63000000-0000-4000-8000-000000000003"]'::jsonb,
    'Review and recognition are preserved under an owned immutable configuration');

SELECT is(public.htn_memory_undo('63000000-0000-4000-8000-000000000001')->>'code', 'NOT_LATEST_REVIEW',
    'Undo refuses an older recall');
SELECT is(public.htn_memory_undo('63000000-0000-4000-8000-000000000002')->>'eventId', '63000000-0000-4000-8000-000000000002',
    'Undo targets latest eligible recall even with a later recognition');
SELECT is(public.htn_memory_undo('63000000-0000-4000-8000-000000000002')->>'eventId', '63000000-0000-4000-8000-000000000002',
    'Lost Undo response can be retried');
SELECT is((SELECT count(*) FROM public.review_event), 3::bigint, 'Undo preserves every original event');
SELECT is((SELECT count(*) FROM public.review_invalidation), 1::bigint, 'Undo appends exactly one invalidation');

SET LOCAL request.jwt.claims = '{"iss":"http://127.0.0.1:54321/auth/v1","aud":"authenticated","sub":"61000000-0000-4000-8000-000000000002","session_id":"62000000-0000-4000-8000-000000000002","role":"authenticated","aal":"aal1"}';
SELECT throws_ok($$SELECT public.htn_memory_invalidate_question('bad-q-v1')$$, '42501', 'Admin inaccessible',
    'AAL1 admin cannot invalidate an item');
SELECT throws_ok($$SELECT public.htn_memory_undo('63000000-0000-4000-8000-000000000001')$$,
    '42501', 'Account inaccessible', 'Pending MFA cannot undo reviews');

SET LOCAL request.jwt.claims = '{"iss":"http://127.0.0.1:54321/auth/v1","aud":"authenticated","sub":"61000000-0000-4000-8000-000000000002","session_id":"62000000-0000-4000-8000-000000000002","role":"authenticated","aal":"aal2"}';
SELECT is((SELECT count(*) FROM public.scheduler_config), 0::bigint, 'Other learner cannot read owner config');
SELECT is((SELECT count(*) FROM public.review_invalidation), 0::bigint, 'Other learner cannot read owner invalidation');
SELECT is(public.htn_memory_undo('63000000-0000-4000-8000-000000000001')->>'code', 'NOT_LATEST_REVIEW',
    'Undo cannot cross accounts');
SELECT is(public.htn_sync_push('65000000-0000-4000-8000-000000000002', gen_random_uuid(), jsonb_build_array(
    pg_temp.memory_event(4, 1, '2026-01-04T00:00:00Z', '64000000-0000-4000-8000-000000000001')
))->'rejected'->0->>'code', 'INVALID_EVENT', 'A review cannot borrow the other account configuration');
SELECT is(public.htn_sync_push('65000000-0000-4000-8000-000000000002', gen_random_uuid(), jsonb_build_array(
    pg_temp.memory_event(4, 1, '2026-01-04T00:00:00Z', '00000000-0000-4000-8000-000000000006', '{"questionRevisionId":"bad-q-v1"}')
))->'accepted', '["63000000-0000-4000-8000-000000000004"]'::jsonb, 'Second learner can use its default scheduler');

SELECT is(public.htn_memory_invalidate_question('bad-q-v1')->'invalidated', '2'::jsonb,
    'AAL2 content invalidation marks the exact question revision in both owner journals');
SELECT is(public.htn_memory_invalidate_question('bad-q-v1')->'invalidated', '0'::jsonb, 'Content invalidation retries are idempotent');

SET LOCAL request.jwt.claims = '{"iss":"http://127.0.0.1:54321/auth/v1","aud":"authenticated","sub":"61000000-0000-4000-8000-000000000001","session_id":"62000000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal1"}';
SELECT is(public.htn_sync_push('65000000-0000-4000-8000-000000000001', gen_random_uuid(), jsonb_build_array(
    pg_temp.memory_event(5, 4, '2999-01-01T00:00:00Z', '64000000-0000-4000-8000-000000000001', '{"questionRevisionId":"bad-q-v1"}')
))->'accepted', '["63000000-0000-4000-8000-000000000005"]'::jsonb, 'Late review of invalid question is still recorded');
SELECT is((SELECT reason FROM public.review_invalidation WHERE target_event_id = '63000000-0000-4000-8000-000000000005'),
    'content_error', 'Invalidation of late review is appended with its ACK');
SELECT ok((SELECT change ? 'effectiveAtMs' FROM public.review_journal
           WHERE change->'event'->>'eventId' = '63000000-0000-4000-8000-000000000005'),
    'Server stores the stable effective time separately from original time');
SELECT is((SELECT count(*) FROM public.review_journal), 8::bigint, 'Config, originals and markers are ordered in one owner journal');

CREATE FUNCTION pg_temp.weights() RETURNS jsonb LANGUAGE sql AS $$ SELECT
    '[0.212,1.2931,2.3065,8.2956,6.4133,0.8334,3.0194,0.001,1.8,0.1666,0.796,1.4835,0.0614,0.2629,1.6483,0.6014,1.8729,0.5425,0.0912,0.0658,0.1542]'::jsonb $$;
SELECT set_config('htn.test.optimizer_cursor', public.htn_sync_read(NULL, true)->>'cursor', true);
SELECT is(public.htn_memory_configure('64000000-0000-4000-8000-000000000002', .85, pg_temp.weights(),
    current_setting('htn.test.optimizer_cursor')::uuid, false)->>'code', 'CONFIRMATION_REQUIRED', 'Optimizer apply requires confirmation');
SELECT is(public.htn_memory_configure('64000000-0000-4000-8000-000000000002', .85, pg_temp.weights(),
    gen_random_uuid(), true)->>'code', 'STALE_OPTIMIZER_PREVIEW', 'Optimizer cannot activate from a changed journal');
SELECT is(public.htn_memory_configure('64000000-0000-4000-8000-000000000002', .85, pg_temp.weights(),
    current_setting('htn.test.optimizer_cursor')::uuid, true)->>'code', 'INSUFFICIENT_HISTORY', 'Needs 400 eligible observations');

DO $$
DECLARE i integer;
BEGIN
    FOR i IN 0..20 LOOP
        PERFORM public.htn_sync_push('65000000-0000-4000-8000-000000000001', gen_random_uuid(), (
            SELECT jsonb_agg(pg_temp.memory_event(n, n, '2026-01-10T00:00:00Z', '64000000-0000-4000-8000-000000000001'))
            FROM generate_series(101 + i * 20, least(120 + i * 20, 502)) n
        ));
    END LOOP;
END;
$$;

SELECT set_config('htn.test.optimizer_cursor', public.htn_sync_read(NULL, true)->>'cursor', true);
SELECT is(public.htn_memory_configure('64000000-0000-4000-8000-000000000002', .85, pg_temp.weights(),
    current_setting('htn.test.optimizer_cursor')::uuid, true)->'weights', pg_temp.weights(), 'Confirmed eligible preview activates exact weights');
SELECT is(public.htn_memory_configure('64000000-0000-4000-8000-000000000002', .85, pg_temp.weights(),
    current_setting('htn.test.optimizer_cursor')::uuid, true)->'weights', pg_temp.weights(), 'Optimizer apply retry retains the committed config');
SELECT is(public.htn_memory_configure('64000000-0000-4000-8000-000000000003', .9)->'weights', pg_temp.weights(),
    'Changing only retention keeps the active weights');
SELECT is((SELECT weights FROM public.scheduler_config WHERE id = '64000000-0000-4000-8000-000000000001'), NULL::jsonb,
    'Activation leaves earlier configuration and its events immutable');

SELECT * FROM finish();
ROLLBACK;
