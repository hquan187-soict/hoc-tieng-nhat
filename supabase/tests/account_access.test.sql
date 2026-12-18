BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT plan(37);

CREATE FUNCTION pg_temp.access_with_claims(claim_overrides jsonb) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
    previous_claims text := current_setting('request.jwt.claims');
    access text;
BEGIN
    PERFORM set_config('request.jwt.claims',
        (jsonb_strip_nulls(previous_claims::jsonb || claim_overrides))::text, true);
    access := public.htn_account_access();
    PERFORM set_config('request.jwt.claims', previous_claims, true);
    RETURN access;
END;
$$;

INSERT INTO auth.users (id) VALUES
    ('31000000-0000-4000-8000-000000000001'),
    ('31000000-0000-4000-8000-000000000002'),
    ('31000000-0000-4000-8000-000000000003');

INSERT INTO htn_private.account_access (user_id, is_admin) VALUES
    ('31000000-0000-4000-8000-000000000001', true),
    ('31000000-0000-4000-8000-000000000002', false);
INSERT INTO auth.sessions (id, user_id) VALUES
    ('32000000-0000-4000-8000-000000000001', '31000000-0000-4000-8000-000000000001'),
    ('32000000-0000-4000-8000-000000000002', '31000000-0000-4000-8000-000000000002'),
    ('32000000-0000-4000-8000-000000000003', '31000000-0000-4000-8000-000000000003');

SELECT ok(NOT has_schema_privilege('authenticated', 'htn_private', 'USAGE'), 'Allowlist and the underlying Push are private');
SELECT ok(NOT has_table_privilege('authenticated', 'htn_private.auth_config', 'INSERT, UPDATE, DELETE'),
    'Authenticated clients cannot change the configured issuer');
SELECT ok(NOT has_function_privilege('anon', 'public.htn_account_access()', 'EXECUTE'), 'Anonymous access check is blocked');
SELECT ok(NOT has_function_privilege('anon', 'public.htn_admin_check()', 'EXECUTE'), 'Anonymous admin check is blocked');

INSERT INTO public.sync_device (id,owner_id) VALUES
    (gen_random_uuid(),'31000000-0000-4000-8000-000000000001');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"iss":"http://127.0.0.1:54321/auth/v1","aud":"authenticated","sub":"31000000-0000-4000-8000-000000000001","session_id":"32000000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal1"}';
SELECT is(public.htn_login_access(), 'needs_mfa', 'Allowlisted administrator needs second factor');
SELECT is(public.htn_account_access(), NULL::text, 'Pending MFA grants no data access');
SELECT is((SELECT count(*) FROM public.sync_device), 0::bigint, 'RLS hides own devices before MFA');
SELECT throws_ok($$SELECT public.htn_memory_configure(gen_random_uuid(),0.91)$$, '42501', NULL, 'No config before MFA');
SELECT throws_ok($$SELECT public.htn_sync_read(NULL,true)$$, '42501', NULL, 'No snapshot before MFA');
SELECT throws_ok($$SELECT public.htn_notebook_exchange(0,'[]')$$, '42501', NULL, 'No notebook before MFA');
SELECT is(public.htn_admin_check(), false, 'AAL1 cannot access admin');
SELECT throws_ok($$SELECT public.htn_content_pack()$$, '42501', NULL, 'Admin content requires MFA');
SET LOCAL request.jwt.claims = '{"iss":"http://127.0.0.1:54321/auth/v1","aud":"authenticated","sub":"31000000-0000-4000-8000-000000000001","session_id":"32000000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}';
SELECT is((SELECT count(*) FROM public.sync_device), 1::bigint, 'Own device readable after MFA');
SELECT is(public.htn_admin_check(), true, 'Allowlisted AAL2 can access admin');
SELECT is(public.htn_content_owner(),false,'MFA admin without owner designation has no reading rights');
SELECT throws_ok($$SELECT public.htn_content_v2_read()$$, '42501', NULL, 'Admin alone cannot read manifest');
SELECT throws_ok($$SELECT public.htn_content_pack(1)$$, '42501', NULL, 'Admin alone cannot read archive');
SET LOCAL request.jwt.claims = '{"iss":"http://127.0.0.1:54321/auth/v1","aud":"authenticated","sub":"31000000-0000-4000-8000-000000000002","session_id":"32000000-0000-4000-8000-000000000002","role":"authenticated","aal":"aal2","user_metadata":{"is_admin":true}}';
SELECT is(public.htn_account_access(), 'owner', 'User metadata cannot add admin membership');
SELECT is(public.htn_admin_check(), false, 'Learner with MFA is still not admin');
SELECT is(public.htn_content_owner(),false,'Legacy learner access does not designate the personal owner');
SELECT is(pg_temp.access_with_claims('{"aud":["another-audience","authenticated"]}'), 'owner', 'Audience array may contain authenticated');
SELECT is(pg_temp.access_with_claims('{"iss":null}'), NULL::text, 'Missing issuer');
SELECT is(pg_temp.access_with_claims('{"iss":17}'), NULL::text, 'Non-string issuer');
SELECT is(pg_temp.access_with_claims('{"iss":"http://127.0.0.1:54321/auth/v1/"}'), NULL::text, 'Issuer must match exactly');
SELECT is(pg_temp.access_with_claims('{"aud":null}'), NULL::text, 'Missing audience');
SELECT is(pg_temp.access_with_claims('{"aud":"other"}'), NULL::text, 'Wrong scalar audience');
SELECT is(pg_temp.access_with_claims('{"aud":""}'), NULL::text, 'Empty scalar audience');
SELECT is(pg_temp.access_with_claims('{"aud":[]}'), NULL::text, 'Empty audience array');
SELECT is(pg_temp.access_with_claims('{"aud":["other"]}'), NULL::text, 'Wrong array audience');
SELECT is(pg_temp.access_with_claims('{"aud":["authenticated",42]}'), NULL::text, 'Mixed-type audience array');
SELECT is(pg_temp.access_with_claims('{"aud":{"authenticated":true}}'), NULL::text, 'Object audience');
RESET ROLE;
DELETE FROM htn_private.auth_config;
SET LOCAL ROLE authenticated;
SELECT is(public.htn_account_access(), NULL::text, 'No access before trusted issuer is configured');
RESET ROLE;
INSERT INTO htn_private.auth_config (issuer) VALUES ('http://127.0.0.1:54321/auth/v1');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"iss":"http://127.0.0.1:54321/auth/v1","aud":"authenticated","sub":"31000000-0000-4000-8000-000000000003","session_id":"32000000-0000-4000-8000-000000000003","role":"authenticated","aal":"aal2"}';
SELECT is(public.htn_account_access(), NULL::text, 'Outside account has no product access');
SELECT throws_ok($$SELECT public.htn_content_pack(1)$$, '42501', NULL, 'Archive requires product access');
SELECT throws_ok($$SELECT public.htn_content_v2_read()$$, '42501', NULL, 'Manifest requires product access');
SELECT throws_ok(
    $$SELECT public.htn_sync_push(gen_random_uuid(), gen_random_uuid(), '[]'::jsonb)$$,
    '42501', 'Account inaccessible', 'Direct Push also blocks accounts outside the allowlist');

RESET ROLE;
DELETE FROM auth.sessions WHERE id = '32000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"iss":"http://127.0.0.1:54321/auth/v1","aud":"authenticated","sub":"31000000-0000-4000-8000-000000000001","session_id":"32000000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}';
SELECT is(public.htn_admin_check(), false, 'An access token from a deleted session no longer grants admin');

SELECT * FROM finish();
ROLLBACK;
