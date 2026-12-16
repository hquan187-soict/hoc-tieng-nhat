BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT plan(30);

INSERT INTO auth.users (id) VALUES ('41000000-0000-4000-8000-000000000001');
INSERT INTO auth.sessions (id, user_id) VALUES ('42000000-0000-4000-8000-000000000001', '41000000-0000-4000-8000-000000000001');
INSERT INTO htn_private.account_access (user_id, is_admin, is_owner) VALUES ('41000000-0000-4000-8000-000000000001', true, true);

CREATE FUNCTION pg_temp.fixture(meaning text, visibility text DEFAULT 'public', meaning_key text DEFAULT 'fictional-cat')
RETURNS jsonb LANGUAGE sql AS $$
    SELECT jsonb_build_array(jsonb_build_object(
        'id','p04-test-cat', 'kind','vocabulary', 'visibility',visibility, 'text','架空猫', 'level','N5',
        'readings',jsonb_build_array('かくうねこ'), 'romaji',jsonb_build_array('kakuuneko'),
        'formation','', 'relatedIds','[]'::jsonb,
        'source','{"url":"https://fixtures.example.invalid/p04/cat","license":"FIXTURE","attribution":"Dữ liệu giả"}'::jsonb,
        'senses',jsonb_build_array(jsonb_build_object('id','p04-test-sense','unitId','p04-test-unit',
            'meaningKey',meaning_key,'meaning',meaning))
    ))
$$;

SELECT ok(NOT has_function_privilege('anon', 'public.htn_content_admin(jsonb)', 'EXECUTE'), 'Guest cannot execute admin RPC');
SELECT ok(NOT has_function_privilege('anon', 'public.htn_content_pack()', 'EXECUTE'), 'Guest cannot read active pack');
SELECT ok(NOT has_function_privilege('anon', 'public.htn_content_pack(integer)', 'EXECUTE'), 'Guest cannot read archives');
SELECT ok(NOT has_function_privilege('anon', 'public.htn_content_v2_read(integer,text,text)', 'EXECUTE'), 'Guest cannot read manifests or audio');

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"iss":"http://127.0.0.1:54321/auth/v1","aud":"authenticated","sub":"41000000-0000-4000-8000-000000000001","session_id":"42000000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal1"}';
SELECT is(public.htn_content_owner(),false,'Owner with admin role still requires MFA');
SELECT throws_ok(
    $$SELECT public.htn_content_admin('{"action":"inspect"}')$$,
    '42501', 'Admin inaccessible', 'An admin at AAL1 cannot inspect drafts');

SET LOCAL request.jwt.claims = '{"iss":"http://127.0.0.1:54321/auth/v1","aud":"authenticated","sub":"41000000-0000-4000-8000-000000000001","session_id":"42000000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}';
SELECT is(public.htn_content_pack(), NULL::jsonb, 'No content before publication');
SELECT is(public.htn_content_admin(jsonb_build_object('action','import','entries',pg_temp.fixture('Riêng tư', 'private')))->>'code',
    'INVALID_ENTRIES', 'Direct RPC rejects private entries');
SELECT is(public.htn_content_admin(jsonb_build_object('action','import','entries',pg_temp.fixture('Nghĩa') #- '{0,source,license}'))->>'code',
    'INVALID_ENTRIES', 'Provenance and license are required');
SELECT is(public.htn_content_admin(jsonb_build_object('action','preview','entries',pg_temp.fixture('Mèo tưởng tượng')))->'added',
    '1'::jsonb, 'Dry-run reports a new item');
SELECT is(public.htn_content_admin('{"action":"inspect"}')->'drafts', '[]'::jsonb, 'Dry-run does not write a draft');

SELECT set_config('htn.test.draft', public.htn_content_admin(
    jsonb_build_object('action','import','entries',pg_temp.fixture('Mèo tưởng tượng')))->>'draftId', true);
SELECT is(public.htn_content_pack(), NULL::jsonb, 'Draft is invisible to the owner reader');
SELECT is(public.htn_content_admin(jsonb_build_object('action','publish','draftId',current_setting('htn.test.draft')))->>'code',
    'REVIEW_REQUIRED', 'An unapproved draft cannot be published');
SELECT is(public.htn_content_pack(), NULL::jsonb, 'Rejected publication leaves the active pointer unchanged');
SELECT is(public.htn_content_admin(jsonb_build_object('action','approve','draftId',current_setting('htn.test.draft')))->'approved',
    'true'::jsonb, 'AAL2 can approve the immutable draft');
SELECT is(public.htn_content_admin(jsonb_build_object('action','publish','draftId',current_setting('htn.test.draft')))->'version',
    '3'::jsonb, 'First publication appends to existing catalog versions');
SELECT is(public.htn_content_admin(jsonb_build_object('action','publish','draftId',current_setting('htn.test.draft')))->'generation',
    '1'::jsonb, 'A retry of the published draft returns the same pointer');
SELECT is(public.htn_content_admin(jsonb_build_object('action','import','entries',pg_temp.fixture('Mèo tưởng tượng'))),
    '{"added":0,"updated":0,"removed":0,"unchanged":1}'::jsonb, 'Reimporting an identical active item cannot create another release');


SELECT is(public.htn_content_pack()->>'sha256',
    encode(sha256(convert_to(public.htn_content_pack()->>'payload', 'UTF8')), 'hex'), 'Owner gets the pinned released payload');
SELECT is((public.htn_content_pack()->>'payload')::jsonb->'entries'->0->'senses'->0->>'meaning',
    'Mèo tưởng tượng', 'Owner sees reviewed Vietnamese and stable catalog IDs');

SET LOCAL ROLE authenticated;
SELECT is(public.htn_content_admin(jsonb_build_object('action','preview','entries',pg_temp.fixture('Mèo trong tưởng tượng')))->'updated',
    '1'::jsonb, 'Dry-run reports the wording update');
SELECT set_config('htn.test.draft2', public.htn_content_admin(
    jsonb_build_object('action','import','entries',pg_temp.fixture('Mèo trong tưởng tượng')))->>'draftId', true);
SELECT public.htn_content_admin(jsonb_build_object('action','approve','draftId',current_setting('htn.test.draft2')));
SELECT is(public.htn_content_admin(jsonb_build_object('action','publish','draftId',current_setting('htn.test.draft2')))->'version',
    '4'::jsonb, 'Second release pins the wording revision and keeps the unit');
SELECT is(public.htn_content_admin('{"action":"rollback","generation":1}')->>'code',
    'RESOLUTION_CONFLICT', 'Stale rollback is rejected');
SELECT is(public.htn_content_admin('{"action":"rollback","generation":2}'),
    '{"version":3,"generation":3}'::jsonb, 'Rollback reactivates version three with higher generation');
SELECT is((public.htn_content_pack()->>'payload')::jsonb->'entries'->0->'senses'->0->>'meaning',
    'Mèo tưởng tượng', 'Client fetch returns the preceding wording after rollback');

SELECT is(public.htn_sync_push('43000000-0000-4000-8000-000000000001',gen_random_uuid(),
    '[{"schemaVersion":1,"eventId":"44000000-0000-4000-8000-000000000001","type":"review.completed",
      "memoryUnitId":"p04-test-unit","deviceSequence":1,"occurredAt":"2026-01-01T00:00:00Z",
      "schedulerConfigId":"45000000-0000-4000-8000-000000000001","contentVersion":4,
      "outcome":"correct_independent"}]'::jsonb)->'accepted',
    '["44000000-0000-4000-8000-000000000001"]'::jsonb, 'A queued review of the rolled-back version remains syncable');

SELECT set_config('htn.test.draft3', public.htn_content_admin(
    jsonb_build_object('action','import','entries',pg_temp.fixture('Nghĩa khác', 'public', 'different')))->>'draftId', true);
SELECT public.htn_content_admin(jsonb_build_object('action','approve','draftId',current_setting('htn.test.draft3')));
SELECT is(public.htn_content_admin(jsonb_build_object('action','publish','draftId',current_setting('htn.test.draft3')))->>'code',
    'CONTENT_CONFLICT', 'Changing stable meaning identity fails before activation');

RESET ROLE;
SELECT is((SELECT jsonb_agg(to_jsonb(s)) FROM htn_private.content_state s),
    '[{"singleton":true,"generation":3,"active":3,"previous":null,"previous_digest":null}]'::jsonb,
    'Publish and rollback only advance the singleton pointer');
SELECT is((SELECT count(*) FROM public.content_release), 4::bigint,
    'Two publications add two releases even after retry and rollback');
SELECT is((SELECT jsonb_agg(jsonb_build_array(generation, published_version, approved_by IS NOT NULL) ORDER BY generation)
    FROM htn_private.content_draft), '[[0,3,true],[1,4,true],[3,null,true]]'::jsonb,
    'Successful and rejected draft history survives publication and rollback');

SELECT * FROM finish();
ROLLBACK;
