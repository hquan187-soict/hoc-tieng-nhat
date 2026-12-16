BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT plan(17);

INSERT INTO auth.users (id) VALUES ('71000000-0000-4000-8000-000000000001');
INSERT INTO auth.sessions (id, user_id) VALUES ('72000000-0000-4000-8000-000000000001', '71000000-0000-4000-8000-000000000001');
INSERT INTO htn_private.account_access (user_id, is_admin, is_owner) VALUES ('71000000-0000-4000-8000-000000000001', true, true);

CREATE FUNCTION pg_temp.bank(answer text) RETURNS jsonb LANGUAGE sql AS $$
    SELECT jsonb_build_array(jsonb_build_object(
        'id','p06-test-verb', 'kind','grammar', 'visibility','public', 'text','休みます', 'level','N5',
        'readings','["やすみます"]'::jsonb, 'romaji','["yasumimasu"]'::jsonb,
        'formation','', 'relatedIds','[]'::jsonb,
        'source','{"url":"https://fixtures.example.invalid/p06/verb","license":"FIXTURE","attribution":"Dữ liệu giả"}'::jsonb,
        'senses','[{"id":"p06-test-sense","unitId":"p06-test-unit","meaningKey":"rest","meaning":"Nghỉ"}]'::jsonb,
        'questions', jsonb_build_array(jsonb_build_object('id','negative','unitId','p06-test-unit','kind','conjugation',
            'prompt','Chuyển sang phủ định.', 'answers',jsonb_build_array(answer),'explanation','Giữ phần trước.',
            'hints','["Giữ gốc","Đổi đuôi"]'::jsonb,'template','polite-negative'))
    ))
$$;

CREATE FUNCTION pg_temp.event(i integer, version integer, revision text, mode text DEFAULT 'recall') RETURNS jsonb LANGUAGE sql AS $$
    SELECT jsonb_build_object('schemaVersion',1,'eventId','73000000-0000-4000-8000-' || lpad(i::text,12,'0'),
        'type','review.completed','memoryUnitId','p06-test-unit','contentVersion',version,'questionRevisionId',revision,
        'occurredAt','2026-01-01T00:00:00Z','schedulerConfigId','00000000-0000-4000-8000-000000000006',
        'outcome','correct_independent','rating',3,'mode',mode,'deviceSequence',i)
$$;

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"iss":"http://127.0.0.1:54321/auth/v1","aud":"authenticated","sub":"71000000-0000-4000-8000-000000000001","session_id":"72000000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}';
SELECT is(public.htn_content_admin(jsonb_build_object('action','import','entries',pg_temp.bank('休みます')))->>'code',
    'INVALID_ENTRIES', 'A conjugation template with the wrong answer cannot be imported');
SELECT is(public.htn_content_admin(jsonb_build_object('action','import','entries',
    jsonb_set(pg_temp.bank('休みません'), '{0,questions,0,unitId}', '"other-unit"')))->>'code',
    'INVALID_ENTRIES', 'A question cannot target another entry');
SELECT set_config('htn.test.draft', public.htn_content_admin(
    jsonb_build_object('action','import','entries',pg_temp.bank('休みません')))->>'draftId', true);
SELECT is(public.htn_content_pack(3), NULL::jsonb, 'Archive cannot show an unpublished draft');
SELECT throws_ok($$SELECT public.htn_memory_invalidate_question('p06-3-negative')$$,
    '22023', 'Question revision was not published', 'An unpublished revision cannot be invalidated');
SELECT is(public.htn_content_admin(jsonb_build_object('action','publish','draftId',current_setting('htn.test.draft')))->>'code',
    'REVIEW_REQUIRED', 'Unreviewed exercises cannot be published');
SELECT is(public.htn_content_admin(jsonb_build_object('action','approve','draftId',current_setting('htn.test.draft')))->>'approved',
    'true', 'Admin marks the whole bank reviewed');
SELECT is(public.htn_content_admin(jsonb_build_object('action','publish','draftId',current_setting('htn.test.draft')))->>'version',
    '3', 'Reviewed questions publish in an immutable version');
SELECT is(public.htn_content_pack()->>'version', '3', 'Active pack includes reviewed exercises');
SELECT is((public.htn_content_pack(3)->>'payload')::jsonb #>> '{entries,0,questions,0,answers,0}', '休みません',
    'Versioned lookup returns the actual approved answer');

SELECT is(public.htn_sync_push('74000000-0000-4000-8000-000000000001', gen_random_uuid(), jsonb_build_array(
    pg_temp.event(1,3,'p06-3-negative'), pg_temp.event(2,3,'p06-4-negative'), pg_temp.event(3,3,'p06-3-negative','recognition')
))->'accepted', '["73000000-0000-4000-8000-000000000001"]'::jsonb, 'Exercise Push binds revision to the correct release and mode');

SELECT set_config('htn.test.draft', public.htn_content_admin(jsonb_build_object('action','import','entries',
    jsonb_set(pg_temp.bank('休みません'), '{0,questions,0,explanation}', '"Thay đuôi ます bằng ません."')))->>'draftId', true);
SELECT public.htn_content_admin(jsonb_build_object('action','approve','draftId',current_setting('htn.test.draft')));
SELECT is(public.htn_content_admin(jsonb_build_object('action','publish','draftId',current_setting('htn.test.draft')))->>'version',
    '4', 'The fix publishes a distinct version');
SELECT is(public.htn_sync_push('74000000-0000-4000-8000-000000000001', gen_random_uuid(), jsonb_build_array(
    pg_temp.event(4,3,'p06-3-negative'), pg_temp.event(5,4,'p06-4-negative')
))->'accepted', '["73000000-0000-4000-8000-000000000004","73000000-0000-4000-8000-000000000005"]'::jsonb,
    'A pinned old exercise and a current exercise are both recorded before invalidation');
SELECT is(public.htn_memory_invalidate_question('p06-3-negative')->>'invalidated', '2', 'Invalidation marks only the old revision');
SELECT is(public.htn_content_pack(3)->'invalidQuestionRevisions', '["p06-3-negative"]'::jsonb,
    'Invalid historical exercise remains auditable with a marker');
SELECT is(public.htn_content_pack()->'invalidQuestionRevisions', '[]'::jsonb, 'New question stays playable');
SELECT is((SELECT count(*) FROM public.review_event), 3::bigint, 'Invalidation preserves original attempts');
SELECT is(public.htn_memory_undo('73000000-0000-4000-8000-000000000005')->>'eventId',
    '73000000-0000-4000-8000-000000000005', 'Valid review of the new revision remains eligible');

SELECT * FROM finish();
ROLLBACK;
