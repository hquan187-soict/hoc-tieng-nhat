CREATE OR REPLACE FUNCTION htn_private.valid_knowledge_entries(entries jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = ''
AS $$
DECLARE
    item jsonb;
    sense jsonb;
    identifiers text[] := '{}';
    senses text[] := '{}';
    units text[] := '{}';
    keys text[];
    token constant text := '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$';
    item_fields constant text[] := ARRAY['id','kind','visibility','text','level','readings','romaji','formation','relatedIds','source','senses'];
    sense_fields constant text[] := ARRAY['id','unitId','meaningKey','meaning'];
    source_fields constant text[] := ARRAY['url','license','attribution'];
BEGIN
    IF jsonb_typeof(entries) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
    IF jsonb_array_length(entries) NOT BETWEEN 1 AND 200 OR octet_length(entries::text) > 500000 THEN RETURN false; END IF;
    FOR item IN SELECT value FROM jsonb_array_elements(entries) LOOP
        IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR jsonb_typeof(item->'source') IS DISTINCT FROM 'object' THEN
            RETURN false;
        END IF;
        IF NOT COALESCE(
            item ?& item_fields AND item - item_fields = '{}'::jsonb
            AND jsonb_typeof(item->'id') = 'string' AND (item->>'id') ~ token
            AND NOT (item->>'id' = ANY(identifiers))
            AND item->>'visibility' = 'public'
            AND item->>'kind' IN ('vocabulary', 'kanji', 'grammar')
            AND item->>'level' IN ('N5', 'N4', 'N3')
            AND jsonb_typeof(item->'text') = 'string' AND length(item->>'text') <= 120 AND length(btrim(item->>'text')) > 0
            AND jsonb_typeof(item->'formation') = 'string' AND length(item->>'formation') <= 400
            AND htn_private.valid_content_strings(item->'readings', 16, 80)
            AND htn_private.valid_content_strings(item->'romaji', 8, 80)
            AND htn_private.valid_content_strings(item->'relatedIds', 12, 64)
            AND jsonb_typeof(item->'senses') = 'array'
            AND (item->'source') ?& source_fields AND (item->'source') - source_fields = '{}'::jsonb
            AND (item->'source'->>'license' = 'FIXTURE'
            AND jsonb_typeof(item->'source'->'url') = 'string'
            AND length(item->'source'->>'url') <= 300
            AND item->'source'->>'url' ~ '^https://fixtures[.]example[.]invalid/[A-Za-z0-9/_-]+$'
            OR item->'source'->>'license' = 'CC BY-SA 4.0' AND item->'source'->>'url' IN
                ('https://www.edrdg.org/pub/Nihongo/JMdict_e.gz','https://www.edrdg.org/pub/Nihongo/kanjidic2.xml.gz')
            OR item->'source'->>'license' = 'ORIGINAL' AND item->'source'->>'url' = 'content/grammar')
            AND jsonb_typeof(item->'source'->'attribution') = 'string'
            AND length(item->'source'->>'attribution') <= 200
            AND length(btrim(item->'source'->>'attribution')) > 0, false
        ) THEN RETURN false; END IF;
        IF jsonb_array_length(item->'senses') NOT BETWEEN 1 AND 8 THEN RETURN false; END IF;

        identifiers := array_append(identifiers, item->>'id');
        keys := '{}';
        FOR sense IN SELECT value FROM jsonb_array_elements(item->'senses') LOOP
            IF jsonb_typeof(sense) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
            IF NOT COALESCE(
                sense ?& sense_fields AND sense - sense_fields = '{}'::jsonb
                AND jsonb_typeof(sense->'id') = 'string' AND sense->>'id' ~ token
                AND jsonb_typeof(sense->'unitId') = 'string' AND sense->>'unitId' ~ token
                AND jsonb_typeof(sense->'meaningKey') = 'string' AND sense->>'meaningKey' ~ token
                AND jsonb_typeof(sense->'meaning') = 'string' AND length(sense->>'meaning') <= 500
                AND length(btrim(sense->>'meaning')) > 0
                AND NOT (sense->>'id' = ANY(senses))
                AND NOT (sense->>'unitId' = ANY(units))
                AND NOT (sense->>'meaningKey' = ANY(keys)), false
            ) THEN RETURN false; END IF;
            senses := array_append(senses, sense->>'id');
            units := array_append(units, sense->>'unitId');
            keys := array_append(keys, sense->>'meaningKey');
        END LOOP;
    END LOOP;

    RETURN NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(entries) n
        CROSS JOIN LATERAL jsonb_array_elements_text(n->'relatedIds') related
        GROUP BY n->>'id', related
        HAVING NOT (related = ANY(identifiers)) OR related = n->>'id' OR count(*) > 1
    );
END;
$$;

CREATE OR REPLACE FUNCTION htn_private.content_v2_validate_payload(m jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
    token CONSTANT text := '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$';
    skills CONSTANT text[] := ARRAY['recall', 'grammar', 'reading', 'listening'];
    version integer;
    ref jsonb;
    body bytea;
    pack jsonb;
    items jsonb := '[]'::jsonb;
    entries jsonb;
    form jsonb;
    q jsonb;
    ordered jsonb;
    sets jsonb := '[]'::jsonb;
    source jsonb;
    ids text[] := '{}';
    track_ids text[] := '{}';
    used_tracks text[] := '{}';
    form_ids text[] := '{}';
    question_ids text[];
    rank integer;
    prior_rank integer;
BEGIN
    IF NOT coalesce(jsonb_typeof(m->'fixture') = 'boolean' AND m->'schemaVersion' = '2'::jsonb
        AND jsonb_typeof(m->'version') = 'number'
        AND (m->>'version') ~ '^[1-9][0-9]{0,8}$'
        AND jsonb_typeof(m->'packs') = 'array' AND jsonb_typeof(m->'sets') = 'array'
        AND jsonb_typeof(m->'tracks') = 'array', false) THEN RETURN NULL; END IF;
    version := (m->>'version')::integer;
    IF jsonb_array_length(m->'packs') NOT BETWEEN 2 AND 64 OR jsonb_array_length(m->'sets') NOT BETWEEN 1 AND 9
        OR jsonb_array_length(m->'tracks') > (CASE WHEN (m->>'fixture')::boolean THEN 60 ELSE 180 END) THEN RETURN NULL; END IF;
    FOR ref IN SELECT value FROM jsonb_array_elements(m->'packs') LOOP
        SELECT b.body INTO body FROM htn_private.content_v2_blob b WHERE b.kind = 'pack' AND b.digest = ref->>'sha256';
        IF NOT coalesce(jsonb_typeof(ref->'id') = 'string' AND (ref->>'id') ~ token AND NOT (ref->>'id' = ANY(ids))
            AND (ref->'bytes') = to_jsonb(octet_length(body)) AND octet_length(body) > 0, false) THEN RETURN NULL; END IF;
        ids := array_append(ids, ref->>'id');
        pack := convert_from(body, 'UTF8')::jsonb;
        IF pack->'version' IS DISTINCT FROM to_jsonb(version) THEN RETURN NULL; END IF;
        items := items || (pack->'entries');
    END LOOP;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(items) e GROUP BY e->>'id' HAVING count(*) > 1)
        OR EXISTS (SELECT 1 FROM jsonb_array_elements(items) e, jsonb_array_elements(e->'senses') s GROUP BY s->>'id' HAVING count(*) > 1)
        OR EXISTS (SELECT 1 FROM jsonb_array_elements(items) e, jsonb_array_elements(e->'senses') s GROUP BY s->>'unitId' HAVING count(*) > 1)
        OR EXISTS (SELECT 1 FROM jsonb_array_elements(items) e, jsonb_array_elements(e->'questions') x GROUP BY x->>'id' HAVING count(*) > 1)
        THEN RETURN NULL; END IF;
    SELECT jsonb_object_agg(e->>'id', jsonb_build_object('level', e->'level', 'source', e->'source')) INTO entries FROM jsonb_array_elements(items) e;
    FOR ref IN SELECT value FROM jsonb_array_elements(m->'tracks') LOOP
        SELECT b.body INTO body FROM htn_private.content_v2_blob b WHERE b.kind = 'audio' AND b.digest = ref->>'sha256';
        IF NOT coalesce(jsonb_typeof(ref->'id') = 'string' AND (ref->>'id') ~ token AND NOT (ref->>'id' = ANY(track_ids))
            AND ref->>'license' = (CASE WHEN (m->>'fixture')::boolean THEN 'FIXTURE' ELSE 'LOCAL-TTS' END) AND jsonb_typeof(ref->'credit') = 'string'
            AND length(btrim(ref->>'credit')) BETWEEN 1 AND 200 AND ref->'bytes' = to_jsonb(octet_length(body))
            AND octet_length(body) > 0, false) THEN RETURN NULL; END IF;
        track_ids := array_append(track_ids, ref->>'id');
    END LOOP;
    FOR form IN SELECT value FROM jsonb_array_elements(m->'sets') LOOP
        IF NOT coalesce(jsonb_typeof(form->'id') = 'string' AND (form->>'id') ~ token
            AND NOT (form->>'id' = ANY(form_ids)) AND (form->>'revision') ~ '^r[1-9][0-9]{0,8}$'
            AND form->>'level' IN ('N5', 'N4', 'N3') AND jsonb_typeof(form->'items') = 'array', false) THEN RETURN NULL; END IF;
        IF jsonb_array_length(form->'items') NOT BETWEEN 1 AND 100 THEN RETURN NULL; END IF;
        form_ids := array_append(form_ids, form->>'id');
        ordered := '[]'::jsonb;
        prior_rank := 0;
        question_ids := '{}';
        FOR q IN SELECT value FROM jsonb_array_elements(form->'items') LOOP
            rank := array_position(skills, q->>'skill');
            source := entries -> (q->>'entryId');
            IF m->'fixture' = 'false'::jsonb AND NOT q ? 'entryId' THEN
                source := jsonb_build_object('level',form->>'level','source',jsonb_build_object(
                    'license','ORIGINAL','url','content/mock','attribution','Học Tiếng Nhật'));
            END IF;
            IF NOT coalesce(jsonb_typeof(q->'id') = 'string' AND (q->>'id') ~ token
                AND NOT (q->>'id' = ANY(question_ids)) AND rank >= prior_rank AND source->>'level' = form->>'level'
                AND jsonb_typeof(q->'prompt') = 'string' AND length(btrim(q->>'prompt')) BETWEEN 1 AND 500
                AND jsonb_typeof(q->'explanation') = 'string' AND length(btrim(q->>'explanation')) BETWEEN 1 AND 500
                AND htn_private.valid_content_strings(q->'options', 4, 500)
                AND q->'correct' IN ('0'::jsonb, '1'::jsonb, '2'::jsonb, '3'::jsonb)
                AND (q->>'correct')::int < jsonb_array_length(q->'options')
                AND (rank <> 3 OR jsonb_typeof(q->'passage') = 'string' AND length(btrim(q->>'passage')) BETWEEN 1 AND 3000)
                AND (CASE WHEN rank = 4 THEN jsonb_typeof(q->'audio') = 'string' AND length(btrim(q->>'audio')) BETWEEN 1 AND 3000
                    AND jsonb_typeof(q->'trackId') = 'string'
                    AND q->>'trackId' = ANY(track_ids) AND (m->'fixture' = 'false'::jsonb OR NOT (q->>'trackId' = ANY(used_tracks)))
                    ELSE NOT (q ? 'trackId' OR q ? 'audio') END), false) THEN RETURN NULL; END IF;
            IF (m->'fixture' = 'true'::jsonb AND jsonb_array_length(q->'options') <> 3)
                OR jsonb_array_length(q->'options') NOT BETWEEN 2 AND 4 OR (SELECT count(DISTINCT lower(btrim(x))) FROM jsonb_array_elements_text(q->'options') x) <> jsonb_array_length(q->'options')
                THEN RETURN NULL; END IF;
            prior_rank := rank;
            question_ids := array_append(question_ids, q->>'id');
            IF rank = 4 THEN used_tracks := array_append(used_tracks, q->>'trackId'); END IF;
            ordered := ordered || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('id', q->'id', 'skill', q->'skill',
                'prompt', q->'prompt', 'options', q->'options', 'correct', q->'correct', 'explanation', q->'explanation',
                'source', source->'source', 'passage', CASE WHEN rank = 3 THEN q->'passage' END, 'audio', q->'audio', 'trackId', q->'trackId')));
        END LOOP;
        sets := sets || jsonb_build_array(jsonb_build_object('id', form->'id', 'level', form->'level', 'revision', form->'revision', 'items', ordered));
    END LOOP;
    IF m->'fixture' = 'false'::jsonb THEN
        IF jsonb_typeof(m->'lessons') IS DISTINCT FROM 'array' OR m ? 'bindings' THEN RETURN NULL; END IF;
        FOR q IN SELECT value FROM jsonb_array_elements(m->'lessons') LOOP
            IF NOT coalesce(q->>'level' IN ('N5','N4','N3') AND q->>'kind' IN ('reading','listening')
                AND q->>'id' ~ token AND length(btrim(q->>'content')) BETWEEN 1 AND 3000
                AND htn_private.valid_content_strings(q->'choices',8,500) AND (q->'choices') ? (q->>'answer')
                AND (q->>'kind' <> 'listening' OR q->>'id' = ANY(track_ids)),false)
                THEN RETURN NULL; END IF;
            IF q->>'kind' = 'listening' THEN used_tracks := array_append(used_tracks,q->>'id'); END IF;
        END LOOP;
        IF NOT track_ids <@ used_tracks THEN RETURN NULL; END IF;
    ELSIF cardinality(used_tracks) <> cardinality(track_ids) THEN RETURN NULL; END IF;
    RETURN jsonb_build_object('sets', sets, 'entries', jsonb_array_length(items));
END;
$$;

CREATE OR REPLACE FUNCTION htn_private.content_v2_validate(m jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
    checked jsonb := htn_private.content_v2_validate_payload(m);
    v integer;
    expected jsonb;
BEGIN
    IF checked IS NULL THEN RETURN NULL; END IF;
    IF m->'fixture' = 'false'::jsonb THEN RETURN checked; END IF;
    IF jsonb_array_length(m->'tracks') = 0 THEN
        IF m ? 'bindings' AND m->'bindings' <> '[]'::jsonb THEN RETURN NULL; END IF;
        RETURN checked;
    END IF;

    -- Exactly one synthetic listening question. No general ID allocator or implicit first sense.
    v := (m->>'version')::integer;
    IF jsonb_array_length(m->'tracks') <> 1 OR v NOT IN (1,2,3) THEN RETURN NULL; END IF;
    SELECT jsonb_build_array(jsonb_build_object(
        'version', v, 'key', v || '/' || (f->>'id') || '/' || (f->>'revision') || '/' || (q->>'id'),
        'shortID', 'e08-10000000-0000-4000-8000-00000000000' || v,
        'unit', e->'senses'->0->>'unitId', 'mode', 'recognition'))
    INTO expected
    FROM jsonb_array_elements(m->'sets') f
    CROSS JOIN LATERAL jsonb_array_elements(f->'items') q
    CROSS JOIN jsonb_array_elements(m->'packs') p
    JOIN htn_private.content_v2_blob b ON b.kind='pack' AND b.digest=p->>'sha256'
    CROSS JOIN LATERAL jsonb_array_elements(convert_from(b.body,'UTF8')::jsonb->'entries') e
    WHERE f->>'id'='p14-fixture-e08' AND f->>'revision'='r' || v
      AND q->>'skill'='listening' AND q->>'id'='listening'
      AND q->>'entryId'='p14-synthetic-b' AND e->>'id'=q->>'entryId'
      AND jsonb_array_length(e->'senses')=1;
    IF expected IS NULL OR m->'bindings' IS DISTINCT FROM expected THEN RETURN NULL; END IF;
    RETURN checked;
END;
$$;

CREATE OR REPLACE FUNCTION public.htn_content_v2_admin(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    action text := p_request->>'action';
    state htn_private.content_v2_state%ROWTYPE;
    draft htn_private.content_v2_draft%ROWTYPE;
    release htn_private.content_v2_release%ROWTYPE;
    m jsonb := p_request->'manifest';
    checked jsonb;
    body bytea;
    pack jsonb;
    digest text;
    version integer;
    old_version integer;
    old_form jsonb;
    new_form jsonb;
    old_answer jsonb;
    new_answer jsonb;
BEGIN
    IF NOT public.htn_admin_check() THEN RAISE EXCEPTION 'Admin inaccessible' USING ERRCODE = '42501'; END IF;
    IF action IN ('inspect', 'preview') THEN
        SELECT * INTO state FROM htn_private.content_v2_state;
    ELSE
        SELECT * INTO state FROM htn_private.content_v2_state FOR UPDATE;
    END IF;
    IF action = 'inspect' THEN
        RETURN to_jsonb(state) - 'singleton';
    END IF;
    IF action IN ('stage-pack', 'stage-audio') THEN
        IF jsonb_typeof(p_request->'body') IS DISTINCT FROM 'string' THEN RETURN '{"code":"INVALID_BLOB"}'; END IF;
        IF action = 'stage-pack' THEN
            body := convert_to(p_request->>'body', 'UTF8');
            IF octet_length(body) NOT BETWEEN 1 AND 524288 THEN RETURN '{"code":"INVALID_BLOB"}'; END IF;
            pack := (p_request->>'body')::jsonb;
            IF pack->'schemaVersion' IS DISTINCT FROM '1'::jsonb OR NOT htn_private.valid_content_entries(pack->'entries')
                THEN RETURN '{"code":"INVALID_ENTRIES"}'; END IF;
        ELSE
            body := decode(p_request->>'body', 'base64');
            IF octet_length(body) NOT BETWEEN 45 AND 380000 OR (substring(body FROM 5 FOR 8) <> convert_to('ftypM4A ', 'UTF8') AND (substring(body FROM 1 FOR 4) <> convert_to('RIFF', 'UTF8')
                OR substring(body FROM 9 FOR 4) <> convert_to('WAVE', 'UTF8'))) THEN RETURN '{"code":"INVALID_BLOB"}'; END IF;
        END IF;
        digest := encode(sha256(body), 'hex');
        IF digest IS DISTINCT FROM p_request->>'sha256' THEN RETURN '{"code":"BLOB_MISMATCH"}'; END IF;
        INSERT INTO htn_private.content_v2_blob VALUES (substring(action FROM 7), digest, body) ON CONFLICT DO NOTHING;
        RETURN jsonb_build_object('sha256', digest, 'bytes', octet_length(body));
    END IF;
    IF action IN ('preview', 'import') THEN
        checked := htn_private.content_v2_validate(m);
        IF checked IS NULL THEN RETURN '{"code":"INVALID_MANIFEST"}'; END IF;
        version := (m->>'version')::integer;
        IF version <= coalesce((SELECT max(r.version) FROM htn_private.content_v2_release r), 0)
            THEN RETURN '{"code":"RELEASE_CONFLICT"}'; END IF;
        digest := encode(sha256(convert_to(state.generation::text || ':' || m::text, 'UTF8')), 'hex');
        IF action = 'import' THEN
            IF p_request->>'draftId' IS DISTINCT FROM digest THEN RETURN '{"code":"DRAFT_CONFLICT"}'; END IF;
            INSERT INTO htn_private.content_v2_draft(id, generation, manifest) VALUES (digest, state.generation, m) ON CONFLICT DO NOTHING;
        END IF;
        RETURN jsonb_build_object('draftId', digest, 'generation', state.generation, 'version', version,
            'entries', checked->'entries', 'sets', jsonb_array_length(checked->'sets'), 'packs', jsonb_array_length(m->'packs'));
    END IF;
    IF action = 'rollback' THEN
        IF p_request->'generation' IS DISTINCT FROM to_jsonb(state.generation) OR state.previous IS NULL
            THEN RETURN '{"code":"RELEASE_CONFLICT"}'; END IF;
        SELECT * INTO release FROM htn_private.content_v2_release r WHERE r.version = state.previous;
        IF NOT FOUND OR htn_private.content_v2_validate(release.manifest) IS NULL THEN RETURN '{"code":"INVALID_MANIFEST"}'; END IF;
        UPDATE htn_private.content_v2_state SET active = state.previous, previous = NULL, generation = state.generation + 1 WHERE singleton IS TRUE;
        RETURN jsonb_build_object('version', state.previous, 'generation', state.generation + 1);
    END IF;
    IF action = 'correct' THEN
        IF p_request->'generation' IS DISTINCT FROM to_jsonb(state.generation) THEN RETURN '{"code":"RELEASE_CONFLICT"}'; END IF;
        old_version := (p_request->>'oldVersion')::integer;
        IF state.active IS NULL OR old_version IS NULL OR state.active <= old_version THEN RETURN '{"code":"INVALID_CORRECTION"}'; END IF;
        SELECT f INTO old_form FROM htn_private.content_v2_release r, jsonb_array_elements(r.sets) f
            WHERE r.version = old_version AND f->>'id' = p_request->>'setId';
        SELECT f INTO new_form FROM htn_private.content_v2_release r, jsonb_array_elements(r.sets) f
            WHERE r.version = state.active AND f->>'id' = p_request->>'setId';
        SELECT q->'options'->((q->>'correct')::integer) INTO old_answer FROM jsonb_array_elements(old_form->'items') q WHERE q->>'id' = p_request->>'questionId';
        SELECT q->'options'->((q->>'correct')::integer) INTO new_answer FROM jsonb_array_elements(new_form->'items') q WHERE q->>'id' = p_request->>'questionId';
        IF old_answer IS NULL OR new_answer IS NULL OR old_answer = new_answer OR old_form->>'revision' = new_form->>'revision'
            THEN RETURN '{"code":"INVALID_CORRECTION"}'; END IF;
        INSERT INTO htn_private.content_v2_correction(revision, replacement, corrected_by)
            VALUES (concat_ws('/', old_version, old_form->>'id', old_form->>'revision', p_request->>'questionId'),
                concat_ws('/', state.active, new_form->>'id', new_form->>'revision', p_request->>'questionId'), auth.uid())
            ON CONFLICT DO NOTHING;
        RETURN jsonb_build_object('invalidated', FOUND);
    END IF;
    IF action IS NULL OR action NOT IN ('approve', 'publish') THEN RETURN '{"code":"INVALID_ACTION"}'; END IF;
    SELECT * INTO draft FROM htn_private.content_v2_draft d WHERE d.id = p_request->>'draftId';
    IF NOT FOUND THEN RETURN '{"code":"DRAFT_CONFLICT"}'; END IF;
    IF action = 'publish' AND draft.published_version = state.active THEN
        RETURN jsonb_build_object('version', state.active, 'generation', state.generation);
    END IF;
    IF draft.generation <> state.generation THEN RETURN '{"code":"DRAFT_CONFLICT"}'; END IF;
    IF action = 'approve' THEN
        UPDATE htn_private.content_v2_draft SET approved_by = auth.uid() WHERE id = draft.id;
        RETURN '{"approved":true}';
    END IF;
    IF draft.approved_by IS NULL THEN RETURN '{"code":"REVIEW_REQUIRED"}'; END IF;
    checked := htn_private.content_v2_validate(draft.manifest);
    IF checked IS NULL THEN RETURN '{"code":"INVALID_MANIFEST"}'; END IF;
    version := (draft.manifest->>'version')::integer;
    IF version <= coalesce((SELECT max(r.version) FROM htn_private.content_v2_release r), 0)
        THEN RETURN '{"code":"RELEASE_CONFLICT"}'; END IF;
    INSERT INTO htn_private.content_v2_release VALUES (version, draft.manifest, checked->'sets', encode(sha256(convert_to(draft.manifest::text, 'UTF8')), 'hex'));
    UPDATE htn_private.content_v2_state SET active = version, previous = state.active, generation = state.generation + 1 WHERE singleton IS TRUE;
    UPDATE htn_private.content_v2_draft SET published_version = version WHERE id = draft.id;
    RETURN jsonb_build_object('version', version, 'generation', state.generation + 1);
EXCEPTION WHEN data_exception THEN
    RETURN '{"code":"INVALID_REQUEST"}';
END;
$$;
