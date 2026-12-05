BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT plan(11);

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
SELECT ok(NOT has_function_privilege('anon', 'public.htn_account_access()', 'EXECUTE'), 'Anonymous access check is blocked');
SELECT ok(NOT has_function_privilege('anon', 'public.htn_admin_check()', 'EXECUTE'), 'Anonymous admin check is blocked');

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"31000000-0000-4000-8000-000000000001","session_id":"32000000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal1"}';
SELECT is(public.htn_account_access(), 'needs_mfa', 'Allowlisted administrator needs second factor');
SELECT is(public.htn_admin_check(), false, 'AAL1 cannot access admin');
SET LOCAL request.jwt.claims = '{"sub":"31000000-0000-4000-8000-000000000001","session_id":"32000000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}';
SELECT is(public.htn_admin_check(), true, 'Allowlisted AAL2 can access admin');
SET LOCAL request.jwt.claims = '{"sub":"31000000-0000-4000-8000-000000000002","session_id":"32000000-0000-4000-8000-000000000002","role":"authenticated","aal":"aal2","user_metadata":{"is_admin":true}}';
SELECT is(public.htn_account_access(), 'owner', 'User metadata cannot add admin membership');
SELECT is(public.htn_admin_check(), false, 'Learner with MFA is still not admin');
SET LOCAL request.jwt.claims = '{"sub":"31000000-0000-4000-8000-000000000003","session_id":"32000000-0000-4000-8000-000000000003","role":"authenticated","aal":"aal2"}';
SELECT is(public.htn_account_access(), NULL::text, 'Outside account has no product access');
SELECT throws_ok(
    $$SELECT public.htn_sync_push(gen_random_uuid(), gen_random_uuid(), '[]'::jsonb)$$,
    '42501', 'Account inaccessible', 'Direct Push also blocks accounts outside the allowlist');

RESET ROLE;
DELETE FROM auth.sessions WHERE id = '32000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"31000000-0000-4000-8000-000000000001","session_id":"32000000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}';
SELECT is(public.htn_admin_check(), false, 'An access token from a deleted session no longer grants admin');

SELECT * FROM finish();
ROLLBACK;
