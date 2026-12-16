BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT no_plan();

CREATE FUNCTION pg_temp.login_fixture(n integer, assurance text DEFAULT 'aal1') RETURNS void
LANGUAGE sql AS $$
    SELECT set_config('request.jwt.claims', jsonb_build_object(
        'iss','http://127.0.0.1:54321/auth/v1','aud','authenticated','role','authenticated',
        'sub','13000000-0000-4000-8000-00000000000' || n,
        'session_id','13100000-0000-4000-8000-00000000000' || n,'aal',assurance)::text, true);
$$;

INSERT INTO auth.users (id, email) SELECT
    ('13000000-0000-4000-8000-00000000000' || n)::uuid,
    'synthetic-p13-' || n || '@example.invalid'
FROM generate_series(1,5) n;
INSERT INTO auth.sessions (id,user_id,created_at) SELECT
    ('13100000-0000-4000-8000-00000000000' || n)::uuid,
    ('13000000-0000-4000-8000-00000000000' || n)::uuid, now()
FROM generate_series(1,5) n;
INSERT INTO auth.sessions (id,user_id,created_at) VALUES
    ('13100000-0000-4000-8000-000000000006','13000000-0000-4000-8000-000000000002',now()),
    ('13100000-0000-4000-8000-000000000007','13000000-0000-4000-8000-000000000002',now() - interval '3 minutes'),
    ('13100000-0000-4000-8000-000000000008','13000000-0000-4000-8000-000000000002',now());
INSERT INTO auth.mfa_amr_claims (id,session_id,created_at,updated_at,authentication_method) VALUES
    (gen_random_uuid(),'13100000-0000-4000-8000-000000000002',now(),now(),'password'),
    (gen_random_uuid(),'13100000-0000-4000-8000-000000000003',now(),now(),'password'),
    (gen_random_uuid(),'13100000-0000-4000-8000-000000000006',now(),now(),'password'),
    (gen_random_uuid(),'13100000-0000-4000-8000-000000000007',now() - interval '3 minutes',now(),'password'),
    (gen_random_uuid(),'13100000-0000-4000-8000-000000000008',now(),now(),'otp');
INSERT INTO htn_private.account_access(user_id,is_admin) VALUES
    ('13000000-0000-4000-8000-000000000001',true),
    ('13000000-0000-4000-8000-000000000002',false),
    ('13000000-0000-4000-8000-000000000003',false);
UPDATE htn_private.account_access SET is_owner = true WHERE user_id = '13000000-0000-4000-8000-000000000002';
INSERT INTO htn_private.data_rights_fixture VALUES ('13000000-0000-4000-8000-000000000002');
INSERT INTO htn_private.signup_invite VALUES
    ('13000000-0000-4000-8000-000000000004',now() + interval '1 day'),
    ('13000000-0000-4000-8000-000000000005',now() - interval '1 minute');
INSERT INTO htn_private.notebook_operation VALUES
    ('13000000-0000-4000-8000-000000000002',1,gen_random_uuid(),'{"kind":"note","body":"notes A"}'),
    ('13000000-0000-4000-8000-000000000003',1,gen_random_uuid(),'{"kind":"note","body":"notes B"}');

INSERT INTO htn_private.content_pack (version,payload,digest)
    VALUES (1,'[]',encode(sha256(convert_to('[]','UTF8')),'hex'));
UPDATE htn_private.content_state SET active=1 WHERE singleton;
SET LOCAL ROLE anon;
SELECT is(public.htn_public_status()->>'registration', 'closed', 'Public default registration closed');
SELECT is(public.htn_community_submit('contact','Synthetic question',null,null,null), 'received', 'Guest contact receives feedback');
SELECT is(public.htn_community_submit('feedback','Synthetic feedback',null,null,null), 'received', 'Guest feedback receives feedback');
SELECT throws_ok($$SELECT public.htn_community_submit('content','Test',null,'item',1)$$,'42501','insufficient_privilege','Content report needs authentication');
SELECT ok(NOT has_function_privilege('anon','public.htn_data_export()','EXECUTE'),'Guests cannot export an account');
RESET ROLE;
SELECT ok(NOT has_function_privilege('authenticated','htn_private.apply_retention(timestamptz)','EXECUTE'),'Retention needs operator role');

SET LOCAL ROLE authenticated;
SELECT pg_temp.login_fixture(1);
SELECT throws_ok($$SELECT public.htn_ops_overview('synthetic')$$,'42501','insufficient_privilege','AAL1 cannot list operations');
SELECT pg_temp.login_fixture(1,'aal2');
SELECT is(public.htn_ops_settings(true,3,'operational'),false,'Default gate cannot be opened by admin');
SELECT is(jsonb_array_length(public.htn_ops_overview('synthetic')->'users'),2,'AAL2 sees learner search results');
SELECT is(public.htn_ops_lock('13000000-0000-4000-8000-000000000003',true),true,'Admin locks learner');
RESET ROLE;
SELECT is((SELECT count(*) FROM auth.sessions WHERE user_id='13000000-0000-4000-8000-000000000003'),0::bigint,'Lock removes prior sessions');
SET LOCAL ROLE authenticated;
SELECT pg_temp.login_fixture(1,'aal2');
SELECT is(public.htn_ops_lock('13000000-0000-4000-8000-000000000003',false),true,'Admin unlocks learner');
RESET ROLE;
INSERT INTO auth.sessions (id,user_id,created_at) VALUES
    ('13100000-0000-4000-8000-000000000003','13000000-0000-4000-8000-000000000003',now());
INSERT INTO auth.mfa_amr_claims (id,session_id,created_at,updated_at,authentication_method) VALUES
    (gen_random_uuid(),'13100000-0000-4000-8000-000000000003',now(),now(),'password');

UPDATE htn_private.ops_config SET fixture_enabled=true, registration_enabled=true, signup_cap=3 WHERE singleton;
SELECT is(public.htn_public_status()->>'registration','closed','Missing meter cannot open registration');
DO $$ BEGIN PERFORM htn_private.record_quota(metric,49,100,now()) FROM htn_private.quota_meter; END $$;
SELECT is(public.htn_public_status()->>'registration','closed','Fresh meters cannot open registration');
SELECT htn_private.record_quota('worker_requests',94,100,now());
SET LOCAL ROLE authenticated;
SELECT pg_temp.login_fixture(1,'aal2');
SELECT is((SELECT meter->>'threshold' FROM jsonb_array_elements(public.htn_ops_overview()->'meters') meter
    WHERE meter->>'metric'='worker_requests'),'85','Warning threshold uses integer-safe ratio');
RESET ROLE;
SELECT htn_private.record_quota('worker_requests',95,100,now());
SET LOCAL ROLE authenticated;
SELECT pg_temp.login_fixture(4);
SELECT ok(NOT has_function_privilege('authenticated','public.htn_registration_claim()','EXECUTE'),'No self-enrollment RPC');
RESET ROLE;
SELECT htn_private.record_quota('worker_requests',1,100,now() - interval '24 hours');
SELECT is(public.htn_public_status()->>'registration','closed','Stale quota fails closed');
SELECT htn_private.record_quota('worker_requests',1,100,now());
SET LOCAL ROLE authenticated;
SELECT pg_temp.login_fixture(5);
SELECT is(public.htn_account_access(),NULL::text,'Expired invitation grants no access');
SELECT pg_temp.login_fixture(4);
SELECT is(public.htn_account_access(),NULL::text,'Invitation alone grants no access');
SELECT is(public.htn_public_status()->>'registration','closed','Registration stays closed below capacity');
SELECT pg_temp.login_fixture(2);
SELECT is(public.htn_account_access(),'owner','Existing owner retains access');
SELECT is(public.htn_content_pack(1)->>'version','1','Owner reads archived content');
SELECT is(public.htn_content_v2_read(),NULL::jsonb,'Owner can query unpublished manifest');
SELECT is(public.htn_data_export()#>>'{account,email}','synthetic-p13-2@example.invalid','Export uses authenticated account');
SELECT is(public.htn_data_export()#>>'{notebook,0,body}','notes A','Export includes only own notebook');
SELECT ok(public.htn_data_export()::text NOT LIKE '%notes B%' AND NOT ((public.htn_data_export()->'account') ? 'encrypted_password'),'Export contains no B notes or credential fields');
SELECT is(public.htn_deletion_status()->>'eligible','true','Deletion offered for eligible fixture');
SELECT is(public.htn_delete_account('13100000-0000-4000-8000-000000000002'),'reauth_required','Existing session is not password reauthentication proof');
SELECT is(public.htn_delete_account('13100000-0000-4000-8000-000000000003'),'reauth_required','Other account proof cannot authorize erasure');
SELECT is(public.htn_delete_account('13100000-0000-4000-8000-000000000007'),'reauth_required','Old password session is rejected');
SELECT is(public.htn_delete_account('13100000-0000-4000-8000-000000000008'),'reauth_required','Non-password session is rejected');
SELECT is(public.htn_delete_account('13100000-0000-4000-8000-000000000006'),'requested','Fresh same account password reauthentication accepts deletion');
SELECT is(public.htn_deletion_status()->>'requested','true','Old signed request can see own deletion acknowledgment');
SELECT is(public.htn_account_access(),NULL::text,'Former session has no product access');
SELECT throws_ok($$SELECT public.htn_notebook_exchange(0,'[]')$$,'42501','insufficient_privilege','Old device cannot submit notebook data after deletion');
SELECT throws_ok($$SELECT public.htn_data_export()$$,'42501','insufficient_privilege','Export disabled for deleted account');
SELECT pg_temp.login_fixture(3);
SELECT is(public.htn_deletion_status()->>'requested','false','No deletion status disclosure across accounts');
SELECT is(public.htn_deletion_status()->>'eligible','false','Normal accounts are excluded from local deletion');
SELECT is(public.htn_data_export()#>>'{notebook,0,body}','notes B','Other account retains access and data');
SELECT is(public.htn_community_submit('content','Synthetic report',null,'fixture-kanji',1),'received','Signed-in content report associates the published version');
SELECT is(public.htn_data_export()#>>'{feedback,0,version}','1','Learner export includes own report');
RESET ROLE;

SELECT is((SELECT count(*) FROM auth.sessions WHERE user_id='13000000-0000-4000-8000-000000000002'),0::bigint,'Deletion removes all A sessions');
SELECT is(htn_private.apply_retention(now())->>'accounts','0','Scheduled erasure respects pending period');
SELECT is((SELECT count(*) FROM htn_private.notebook_operation WHERE owner_id='13000000-0000-4000-8000-000000000002'),1::bigint,'Pending rows inaccessible but retained until due');
SELECT is(htn_private.apply_retention(now()+interval '8 days')->>'accounts','1','Due synthetic account erased');
SELECT is((SELECT count(*) FROM auth.users WHERE id='13000000-0000-4000-8000-000000000002'),0::bigint,'Auth user erased');
SELECT is((SELECT count(*) FROM htn_private.notebook_operation WHERE owner_id='13000000-0000-4000-8000-000000000002'),0::bigint,'Notebook cascades for erased account');
SELECT is(htn_private.apply_retention(now()+interval '8 days')->>'accounts','0','Repeated retention preserves tombstone');
SELECT throws_ok($$INSERT INTO auth.users(id,email) VALUES
    ('13000000-0000-4000-8000-000000000002','synthetic-p13-2@example.invalid')$$,
    '23000','Account deletion recorded','Old Auth identity cannot be reinserted while tombstone persists');
SELECT throws_ok($$INSERT INTO htn_private.account_access(user_id) VALUES ('13000000-0000-4000-8000-000000000002')$$,
    '23000','Account deletion recorded','Product account cannot be reinserted while tombstone persists');
SELECT is(htn_private.apply_retention(now()+interval '91 days')->>'feedback','3','Fixture retention clears expired feedback');
SELECT is((SELECT count(*) FROM htn_private.ops_audit),0::bigint,'Fixture retention clears expired audit');
SELECT is((SELECT count(*) FROM htn_private.account_tombstone),1::bigint,'Tombstone survives other retention');
INSERT INTO htn_private.community_feedback(kind,message) SELECT 'feedback','Synthetic rate check' FROM generate_series(1,30);
SET LOCAL ROLE anon;
SET LOCAL request.jwt.claims = '{}';
SELECT is(public.htn_community_submit('contact','Synthetic overflow',null,null,null),'limited','Database rate limit also applies to direct contact RPC');
RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
