BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT plan(27);

INSERT INTO auth.users (id) VALUES
    ('d1300000-0000-4000-8000-000000000001'), ('d1300000-0000-4000-8000-000000000002'),
    ('d1300000-0000-4000-8000-000000000003');
INSERT INTO htn_private.account_access (user_id) VALUES
    ('d1300000-0000-4000-8000-000000000001'), ('d1300000-0000-4000-8000-000000000002'),
    ('d1300000-0000-4000-8000-000000000003');
INSERT INTO auth.sessions (id, user_id) VALUES
    ('d1300000-0000-4000-8100-000000000001', 'd1300000-0000-4000-8000-000000000001'),
    ('d1300000-0000-4000-8100-000000000002', 'd1300000-0000-4000-8000-000000000002'),
    ('d1300000-0000-4000-8100-000000000003', 'd1300000-0000-4000-8000-000000000003');
INSERT INTO htn_private.course_choice (owner_id, key, value, at, revision)
    SELECT 'd1300000-0000-4000-8000-000000000003', 'known:item-' || n, 'true', 1, n FROM generate_series(1, 501) n;

CREATE FUNCTION pg_temp.page(p_cursor bigint, p_changes text DEFAULT '[]') RETURNS jsonb LANGUAGE sql AS
    $$SELECT public.htn_course_exchange(p_cursor, p_changes::jsonb)$$;
CREATE FUNCTION pg_temp.value_of(p_key text) RETURNS jsonb LANGUAGE sql AS
    $$SELECT change->'value' FROM jsonb_array_elements(public.htn_course_exchange(0, '[]')->'changes') change WHERE change->>'key' = p_key$$;

SELECT ok(NOT has_function_privilege('anon', 'public.htn_course_exchange(bigint,jsonb)', 'EXECUTE'), 'Guest cannot exchange');
SELECT ok(NOT has_table_privilege('authenticated', 'htn_private.course_choice', 'SELECT,INSERT,UPDATE,DELETE'),
    'Choices are kept behind the owner-scoped RPC');
SELECT ok(htn_private.valid_course_change('{"key":"known:N5_a-B","value":true,"at":1}'), 'Every entry ID the content allows is accepted');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"iss":"http://127.0.0.1:54321/auth/v1","aud":"authenticated","sub":"d1300000-0000-4000-8000-000000000001","session_id":"d1300000-0000-4000-8100-000000000001","role":"authenticated","aal":"aal1"}';

SELECT is(pg_temp.page(0, '[{"key":"place","value":{"lesson":14,"held":null},"at":1000},{"key":"known:n5-a","value":true,"at":1000}]'),
    '{"cursor":2,"more":false,"changes":[{"key":"place","value":{"lesson":14,"held":null},"at":1000},{"key":"known:n5-a","value":true,"at":1000}]}'::jsonb,
    'Two choices are stored and returned in order');
SELECT is(pg_temp.page(2, '[{"key":"place","value":{"lesson":14,"held":null},"at":1000},{"key":"known:n5-a","value":true,"at":1000}]'),
    '{"cursor":2,"more":false,"changes":[]}'::jsonb, 'Sending the same batch again changes nothing');
SELECT is(pg_temp.page(2, '[{"key":"known:n5-a","value":false,"at":999}]'), '{"cursor":2,"more":false,"changes":[]}'::jsonb, 'An older choice loses');
SELECT is(pg_temp.page(2, '[{"key":"known:n5-a","value":false,"at":1000}]'), '{"cursor":2,"more":false,"changes":[]}'::jsonb, 'A tie keeps the stored choice');
SELECT is(pg_temp.page(2, '[{"key":"known:n5-a","value":false,"at":1001}]'),
    '{"cursor":3,"more":false,"changes":[{"key":"known:n5-a","value":false,"at":1001}]}'::jsonb, 'A newer choice wins');
SELECT is(pg_temp.value_of('place'), '{"lesson":14,"held":null}'::jsonb, 'Other choices stay');
SELECT ok((pg_temp.page(3, jsonb_build_array(jsonb_build_object('key', 'known:n5-b', 'value', true,
        'at', (extract(epoch FROM clock_timestamp()) * 1000)::bigint + 86400000))::text)->'changes'->0->>'at')::bigint
    <= (extract(epoch FROM clock_timestamp()) * 1000)::bigint + 1000, 'A clock far ahead is replaced by the server clock');
SELECT is(jsonb_array_length(pg_temp.page(99)->'changes'), 3, 'A cursor from before a restore reads everything again');

SELECT throws_ok($$SELECT pg_temp.page(0, '[{"key":"tags:x","value":true,"at":1}]')$$, '22023', NULL, 'Unknown key');
SELECT throws_ok($$SELECT pg_temp.page(0, '[{"key":"place","value":{"lesson":1},"at":1}]')$$, '22023', NULL, 'Place needs both numbers');
SELECT throws_ok($$SELECT pg_temp.page(0, '[{"key":"place","value":{"lesson":0,"held":null},"at":1}]')$$, '22023', NULL, 'Lesson zero');
SELECT throws_ok($$SELECT pg_temp.page(0, '[{"key":"place","value":{"lesson":1.5,"held":null},"at":1}]')$$, '22023', NULL, 'Fractional lesson');
SELECT throws_ok($$SELECT pg_temp.page(0, '[{"key":"place","value":true,"at":1}]')$$, '22023', NULL, 'Place is not a flag');
SELECT throws_ok($$SELECT pg_temp.page(0, '[{"key":"known:a","value":"yes","at":1}]')$$, '22023', NULL, 'Known is a flag');
SELECT throws_ok($$SELECT pg_temp.page(0, '[{"key":"known:a","value":true,"at":"1"}]')$$, '22023', NULL, 'Time is a number');
SELECT throws_ok($$SELECT pg_temp.page(0, '[{"key":"known:a","value":true,"at":1,"extra":1}]')$$, '22023', NULL, 'Extra field');
SELECT throws_ok($$SELECT pg_temp.page(0, '[1]')$$, '22023', NULL, 'A change is an object');
SELECT throws_ok($$SELECT pg_temp.page(0, (SELECT jsonb_agg(jsonb_build_object('key', 'known:a', 'value', true, 'at', n)) FROM generate_series(1, 201) n)::text)$$,
    '22023', NULL, 'At most 200 changes');

SELECT is(jsonb_array_length(public.htn_data_export()->'course'), 3, 'The export has the choices');
SET LOCAL request.jwt.claims = '{"iss":"http://127.0.0.1:54321/auth/v1","aud":"authenticated","sub":"d1300000-0000-4000-8000-000000000002","session_id":"d1300000-0000-4000-8100-000000000002","role":"authenticated","aal":"aal1"}';
SELECT is(pg_temp.page(0), '{"cursor":0,"more":false,"changes":[]}'::jsonb, 'B reads nothing from A');
SET LOCAL request.jwt.claims = '{"iss":"http://127.0.0.1:54321/auth/v1","aud":"authenticated","sub":"d1300000-0000-4000-8000-000000000003","session_id":"d1300000-0000-4000-8100-000000000003","role":"authenticated","aal":"aal1"}';
SELECT results_eq($$SELECT jsonb_array_length(page->'changes'), page->'more', page->'cursor' FROM pg_temp.page(0) page$$,
    $$VALUES (500, 'true'::jsonb, '500'::jsonb)$$, 'A full page says there is more');
SELECT results_eq($$SELECT jsonb_array_length(page->'changes'), page->'more', page->'cursor' FROM pg_temp.page(500) page$$,
    $$VALUES (1, 'false'::jsonb, '501'::jsonb)$$, 'The last page ends');
RESET ROLE;
UPDATE htn_private.account_access SET locked_at = now() WHERE user_id = 'd1300000-0000-4000-8000-000000000003';
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT pg_temp.page(0)$$, '42501', NULL, 'A locked account is refused');
RESET ROLE;
DELETE FROM auth.users WHERE id = 'd1300000-0000-4000-8000-000000000003';
SELECT is((SELECT count(*) FROM htn_private.course_choice WHERE owner_id = 'd1300000-0000-4000-8000-000000000003'), 0::bigint,
    'Deleting the account removes its choices');
SELECT * FROM finish();
ROLLBACK;
