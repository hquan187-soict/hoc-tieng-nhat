-- Reviewed packs extend the catalog without rewriting versions referenced by reviews.
CREATE TABLE htn_private.content_pack (
    version integer PRIMARY KEY REFERENCES public.content_release(version),
    payload text NOT NULL CHECK (octet_length(payload) BETWEEN 1 AND 524288),
    digest text NOT NULL CHECK (digest = encode(sha256(convert_to(payload, 'UTF8')), 'hex'))
);
CREATE TABLE htn_private.content_state (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    generation integer NOT NULL DEFAULT 0,
    active integer REFERENCES htn_private.content_pack(version),
    previous integer REFERENCES htn_private.content_pack(version),
    previous_digest text
);
INSERT INTO htn_private.content_state DEFAULT VALUES;

CREATE TABLE htn_private.content_draft (
    id text PRIMARY KEY,
    generation integer NOT NULL,
    entries jsonb NOT NULL,
    approved_by uuid,
    published_version integer REFERENCES htn_private.content_pack(version)
);
ALTER TABLE htn_private.content_pack ENABLE ROW LEVEL SECURITY;
ALTER TABLE htn_private.content_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE htn_private.content_draft ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION htn_private.valid_content_strings(value jsonb, items integer, chars integer) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = ''
AS $$
    SELECT CASE WHEN jsonb_typeof(value) = 'array' THEN
        jsonb_array_length(value) <= items AND NOT EXISTS (
            SELECT 1 FROM jsonb_array_elements(value) n
            WHERE jsonb_typeof(n) <> 'string' OR length(btrim(n #>> '{}')) = 0 OR length(n #>> '{}') > chars
        ) ELSE false END
$$;

CREATE FUNCTION htn_private.valid_content_entries(entries jsonb) RETURNS boolean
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
            AND htn_private.valid_content_strings(item->'readings', 8, 80)
            AND htn_private.valid_content_strings(item->'romaji', 8, 80)
            AND htn_private.valid_content_strings(item->'relatedIds', 12, 64)
            AND jsonb_typeof(item->'senses') = 'array'
            AND (item->'source') ?& source_fields AND (item->'source') - source_fields = '{}'::jsonb
            AND item->'source'->>'license' = 'FIXTURE'
            AND jsonb_typeof(item->'source'->'url') = 'string'
            AND length(item->'source'->>'url') <= 300
            AND item->'source'->>'url' ~ '^https://fixtures[.]example[.]invalid/[A-Za-z0-9/_-]+$'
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

CREATE FUNCTION htn_private.build_content_release(p_entries jsonb) RETURNS integer
LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
    next_version integer;
    item jsonb;
    sense jsonb;
    related text;
    item_id text;
    sense_id text;
    unit_id text;
    source_id text;
    revision_id text;
BEGIN
    SELECT COALESCE(max(version), 0) + 1 INTO next_version FROM public.content_release;
    INSERT INTO public.content_release VALUES (next_version);

    FOR item IN SELECT value FROM jsonb_array_elements(p_entries) LOOP
        item_id := item->>'id';
        source_id := 'p04-' || encode(sha256(convert_to((item->'source')::text, 'UTF8')), 'hex');
        INSERT INTO public.source VALUES (source_id, item->'source'->>'url', item->'source'->>'license',
            item->'source'->>'attribution') ON CONFLICT DO NOTHING;
        INSERT INTO public.knowledge_item VALUES (item_id, item->>'kind') ON CONFLICT DO NOTHING;
        IF NOT EXISTS (SELECT 1 FROM public.knowledge_item k WHERE k.id = item_id AND k.kind = item->>'kind') THEN
            RAISE EXCEPTION 'CONTENT_IDENTITY_CONFLICT' USING ERRCODE = '23514';
        END IF;
        INSERT INTO public.release_knowledge_item
        VALUES (next_version, item_id, item->>'text', ARRAY(SELECT jsonb_array_elements_text(item->'readings')),
            NULLIF(item->>'formation', ''), item->>'level', source_id);

        FOR sense IN SELECT value FROM jsonb_array_elements(item->'senses') LOOP
            sense_id := sense->>'id';
            unit_id := sense->>'unitId';
            revision_id := 'p04-' || next_version || '-' || sense_id;
            INSERT INTO public.sense VALUES (sense_id, item_id, sense->>'meaningKey') ON CONFLICT DO NOTHING;
            INSERT INTO public.memory_unit VALUES (unit_id, sense_id, 'meaning') ON CONFLICT DO NOTHING;
            IF NOT EXISTS (SELECT 1 FROM public.sense s WHERE s.id = sense_id AND s.item_id = item->>'id'
                           AND s.meaning_key = sense->>'meaningKey')
               OR NOT EXISTS (SELECT 1 FROM public.memory_unit u WHERE u.id = unit_id AND u.sense_id = sense->>'id'
                              AND u.dimension = 'meaning') THEN
                RAISE EXCEPTION 'CONTENT_IDENTITY_CONFLICT' USING ERRCODE = '23514';
            END IF;
            INSERT INTO public.sense_revision VALUES (revision_id, sense_id, source_id, sense->>'meaning', 'approved');
            INSERT INTO public.revision_provenance VALUES (revision_id, 'wording', source_id);
            INSERT INTO public.release_sense_version VALUES (next_version, sense_id, revision_id, 'active');
            INSERT INTO public.release_memory_unit VALUES (next_version, unit_id, sense_id);
        END LOOP;
    END LOOP;

    FOR item IN SELECT value FROM jsonb_array_elements(p_entries) LOOP
        FOR related IN SELECT jsonb_array_elements_text(item->'relatedIds') LOOP
            source_id := 'p04-' || encode(sha256(convert_to((item->'source')::text, 'UTF8')), 'hex');
            INSERT INTO public.knowledge_relation VALUES (next_version, item->>'id', related, 'related', source_id);
        END LOOP;
    END LOOP;
    INSERT INTO htn_private.content_pack(version, payload, digest)
    SELECT next_version, body, encode(sha256(convert_to(body, 'UTF8')), 'hex')
    FROM (SELECT jsonb_build_object('schemaVersion', 1, 'version', next_version, 'entries', p_entries)::text AS body) pack;
    RETURN next_version;
END;
$$;

CREATE FUNCTION public.htn_content_pack() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
    SELECT jsonb_build_object('schemaVersion', 1, 'generation', state.generation,
        'version', pack.version, 'bytes', octet_length(pack.payload), 'sha256', pack.digest, 'payload', pack.payload)
    FROM htn_private.content_state state JOIN htn_private.content_pack pack ON pack.version = state.active
$$;
REVOKE ALL ON FUNCTION public.htn_content_pack() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.htn_content_pack() TO anon, authenticated;

CREATE FUNCTION public.htn_content_admin(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    action text := p_request->>'action';
    state htn_private.content_state%ROWTYPE;
    active_pack htn_private.content_pack%ROWTYPE;
    draft htn_private.content_draft%ROWTYPE;
    entries jsonb := p_request->'entries';
    change_set jsonb;
    draft_id text;
    next_version integer;
BEGIN
    IF NOT public.htn_admin_check() THEN RAISE EXCEPTION 'Admin inaccessible' USING ERRCODE = '42501'; END IF;
    -- The pointer and draft base are compared and changed under the same writer lock.
    SELECT * INTO state FROM htn_private.content_state FOR UPDATE;
    SELECT * INTO active_pack FROM htn_private.content_pack WHERE version = state.active;

    IF action = 'inspect' THEN
        RETURN jsonb_build_object('generation', state.generation, 'active', state.active, 'previous', state.previous,
            'drafts', COALESCE((
                SELECT jsonb_agg(jsonb_build_object('id', d.id, 'approved', d.approved_by IS NOT NULL, 'entries', d.entries))
                FROM htn_private.content_draft d
                WHERE d.generation = state.generation AND d.published_version IS NULL
            ), '[]'::jsonb));
    END IF;

    IF action IN ('preview', 'import') THEN
        IF NOT htn_private.valid_content_entries(entries) THEN RETURN '{"code":"INVALID_ENTRIES"}'::jsonb; END IF;
        SELECT jsonb_build_object(
            'added', count(*) FILTER (WHERE old.value IS NULL),
            'updated', count(*) FILTER (WHERE old.value IS NOT NULL AND new.value IS NOT NULL AND old.value <> new.value),
            'unchanged', count(*) FILTER (WHERE old.value = new.value),
            'removed', count(*) FILTER (WHERE new.value IS NULL)) INTO change_set
        FROM jsonb_array_elements(entries) new
        FULL JOIN jsonb_array_elements(COALESCE(active_pack.payload::jsonb->'entries', '[]'::jsonb)) old
            ON new.value->>'id' = old.value->>'id';
        IF action = 'preview' THEN RETURN change_set; END IF;
        IF change_set @> '{"added":0,"updated":0,"removed":0}'::jsonb THEN RETURN change_set; END IF;

        draft_id := encode(sha256(convert_to(state.generation::text || ':' || entries::text, 'UTF8')), 'hex');
        -- There is one current candidate. Reimporting identical bytes retains approval.
        DELETE FROM htn_private.content_draft WHERE published_version IS NULL AND id <> draft_id;
        INSERT INTO htn_private.content_draft(id, generation, entries) VALUES (draft_id, state.generation, entries)
        ON CONFLICT DO NOTHING;
        RETURN change_set || jsonb_build_object('draftId', draft_id);
    END IF;

    IF action = 'rollback' THEN
        IF p_request->'generation' IS DISTINCT FROM to_jsonb(state.generation) OR state.previous IS NULL THEN
            RETURN '{"code":"RESOLUTION_CONFLICT"}'::jsonb;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM htn_private.content_pack WHERE version = state.previous
                       AND encode(sha256(convert_to(payload, 'UTF8')), 'hex') = state.previous_digest) THEN
            RETURN '{"code":"PACK_MISMATCH"}'::jsonb;
        END IF;
        UPDATE htn_private.content_state SET active = state.previous, previous = NULL, previous_digest = NULL,
            generation = state.generation + 1;
        RETURN jsonb_build_object('version', state.previous, 'generation', state.generation + 1);
    END IF;

    IF action NOT IN ('approve', 'publish') OR action IS NULL THEN RETURN '{"code":"INVALID_ACTION"}'::jsonb; END IF;
    SELECT * INTO draft FROM htn_private.content_draft WHERE id = p_request->>'draftId';
    IF NOT FOUND THEN RETURN '{"code":"DRAFT_CONFLICT"}'::jsonb; END IF;
    IF action = 'publish' AND draft.published_version = state.active THEN
        RETURN jsonb_build_object('version', state.active, 'generation', state.generation);
    END IF;
    IF draft.generation <> state.generation THEN RETURN '{"code":"DRAFT_CONFLICT"}'::jsonb; END IF;

    IF action = 'approve' THEN
        UPDATE htn_private.content_draft SET approved_by = auth.uid() WHERE id = draft.id;
        RETURN jsonb_build_object('approved', true);
    END IF;
    IF draft.approved_by IS NULL THEN RETURN '{"code":"REVIEW_REQUIRED"}'::jsonb; END IF;

    BEGIN
        next_version := htn_private.build_content_release(draft.entries);
    EXCEPTION WHEN unique_violation OR check_violation OR foreign_key_violation THEN
        RETURN '{"code":"CONTENT_CONFLICT"}'::jsonb;
    END;
    UPDATE htn_private.content_state SET active = next_version, previous = state.active,
        previous_digest = active_pack.digest, generation = state.generation + 1;
    UPDATE htn_private.content_draft SET published_version = next_version WHERE id = draft.id;
    RETURN jsonb_build_object('version', next_version, 'generation', state.generation + 1);
END;
$$;
REVOKE ALL ON FUNCTION public.htn_content_admin(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.htn_content_admin(jsonb) TO authenticated;
