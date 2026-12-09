-- Isolated fixture format. The v1 catalog, pointers and review-event targets are independent.
CREATE TABLE htn_private.content_v2_blob (
    kind text NOT NULL CHECK (kind IN ('pack', 'audio')),
    digest text NOT NULL,
    body bytea NOT NULL CHECK (octet_length(body) BETWEEN 1 AND 524288),
    PRIMARY KEY (kind, digest),
    CHECK (digest = encode(sha256(body), 'hex'))
);
CREATE TABLE htn_private.content_v2_release (
    version integer PRIMARY KEY CHECK (version > 0),
    manifest jsonb NOT NULL,
    sets jsonb NOT NULL,
    digest text NOT NULL CHECK (digest = encode(sha256(convert_to(manifest::text, 'UTF8')), 'hex'))
);
CREATE TABLE htn_private.content_v2_state (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    generation integer NOT NULL DEFAULT 0,
    active integer REFERENCES htn_private.content_v2_release(version),
    previous integer REFERENCES htn_private.content_v2_release(version)
);
INSERT INTO htn_private.content_v2_state DEFAULT VALUES;
CREATE TABLE htn_private.content_v2_draft (
    id text PRIMARY KEY,
    generation integer NOT NULL,
    manifest jsonb NOT NULL,
    approved_by uuid,
    published_version integer REFERENCES htn_private.content_v2_release(version)
);
CREATE TABLE htn_private.content_v2_correction (
    revision text PRIMARY KEY,
    replacement text NOT NULL,
    corrected_by uuid NOT NULL,
    corrected_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE htn_private.content_v2_blob ENABLE ROW LEVEL SECURITY;
ALTER TABLE htn_private.content_v2_release ENABLE ROW LEVEL SECURITY;
ALTER TABLE htn_private.content_v2_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE htn_private.content_v2_draft ENABLE ROW LEVEL SECURITY;
ALTER TABLE htn_private.content_v2_correction ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION htn_private.content_v2_validate(m jsonb) RETURNS jsonb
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
    IF NOT coalesce(m->'fixture' = 'true'::jsonb AND m->'schemaVersion' = '2'::jsonb
        AND jsonb_typeof(m->'version') = 'number'
        AND (m->>'version') ~ '^[1-9][0-9]{0,8}$'
        AND jsonb_typeof(m->'packs') = 'array' AND jsonb_typeof(m->'sets') = 'array'
        AND jsonb_typeof(m->'tracks') = 'array', false) THEN RETURN NULL; END IF;
    version := (m->>'version')::integer;
    IF jsonb_array_length(m->'packs') NOT BETWEEN 2 AND 64 OR jsonb_array_length(m->'sets') NOT BETWEEN 1 AND 9
        OR jsonb_array_length(m->'tracks') > 60 THEN RETURN NULL; END IF;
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
            AND ref->>'license' = 'FIXTURE' AND jsonb_typeof(ref->'credit') = 'string'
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
            IF NOT coalesce(jsonb_typeof(q->'id') = 'string' AND (q->>'id') ~ token
                AND NOT (q->>'id' = ANY(question_ids)) AND rank >= prior_rank AND source->>'level' = form->>'level'
                AND jsonb_typeof(q->'prompt') = 'string' AND length(btrim(q->>'prompt')) BETWEEN 1 AND 500
                AND jsonb_typeof(q->'explanation') = 'string' AND length(btrim(q->>'explanation')) BETWEEN 1 AND 500
                AND htn_private.valid_content_strings(q->'options', 3, 500) AND q->'correct' IN ('0'::jsonb, '1'::jsonb, '2'::jsonb)
                AND (rank <> 3 OR jsonb_typeof(q->'passage') = 'string' AND length(btrim(q->>'passage')) BETWEEN 1 AND 3000)
                AND (CASE WHEN rank = 4 THEN jsonb_typeof(q->'audio') = 'string' AND length(btrim(q->>'audio')) BETWEEN 1 AND 3000
                    AND jsonb_typeof(q->'trackId') = 'string'
                    AND q->>'trackId' = ANY(track_ids) AND NOT (q->>'trackId' = ANY(used_tracks))
                    ELSE NOT (q ? 'trackId' OR q ? 'audio') END), false) THEN RETURN NULL; END IF;
            IF jsonb_array_length(q->'options') <> 3 OR (SELECT count(DISTINCT lower(btrim(x))) FROM jsonb_array_elements_text(q->'options') x) <> 3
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
    IF cardinality(used_tracks) <> cardinality(track_ids) THEN RETURN NULL; END IF;
    RETURN jsonb_build_object('sets', sets, 'entries', jsonb_array_length(items));
END;
$$;

CREATE FUNCTION public.htn_content_v2_admin(p_request jsonb) RETURNS jsonb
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
            IF octet_length(body) NOT BETWEEN 45 AND 380000 OR substring(body FROM 1 FOR 4) <> convert_to('RIFF', 'UTF8')
                OR substring(body FROM 9 FOR 4) <> convert_to('WAVE', 'UTF8') THEN RETURN '{"code":"INVALID_BLOB"}'; END IF;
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

CREATE FUNCTION public.htn_content_v2_read(p_version integer DEFAULT NULL, p_kind text DEFAULT NULL, p_id text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    state htn_private.content_v2_state%ROWTYPE;
    release htn_private.content_v2_release%ROWTYPE;
    ref jsonb;
    body bytea;
BEGIN
    SELECT * INTO state FROM htn_private.content_v2_state;
    SELECT * INTO release FROM htn_private.content_v2_release r WHERE r.version = coalesce(p_version, state.active);
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF p_kind IS NULL THEN
        RETURN jsonb_build_object('version', release.version, 'generation', state.generation, 'manifest', release.manifest,
            'manifestPayload', release.manifest::text,
            'sha256', release.digest, 'sets', release.sets, 'packCount', jsonb_array_length(release.manifest->'packs'),
            'invalidated', coalesce((SELECT jsonb_agg(revision ORDER BY revision) FROM htn_private.content_v2_correction), '[]'::jsonb));
    END IF;
    IF p_kind NOT IN ('pack', 'audio') THEN RETURN NULL; END IF;
    SELECT x INTO ref FROM jsonb_array_elements(release.manifest->(CASE WHEN p_kind = 'pack' THEN 'packs' ELSE 'tracks' END)) x WHERE x->>'id' = p_id;
    IF NOT FOUND THEN RETURN NULL; END IF;
    SELECT b.body INTO body FROM htn_private.content_v2_blob b WHERE b.kind = p_kind AND b.digest = ref->>'sha256';
    RETURN jsonb_build_object('sha256', ref->'sha256', 'bytes', octet_length(body),
        'body', CASE WHEN p_kind = 'pack' THEN convert_from(body, 'UTF8') ELSE encode(body, 'base64') END);
END;
$$;

REVOKE ALL ON FUNCTION public.htn_content_v2_admin(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.htn_content_v2_read(integer, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.htn_content_v2_admin(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.htn_content_v2_read(integer, text, text) TO anon, authenticated;
