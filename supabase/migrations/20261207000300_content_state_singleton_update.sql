-- Scope pointer transitions to the singleton row required by hosted safeupdate.
CREATE OR REPLACE FUNCTION public.htn_content_admin(p_request jsonb) RETURNS jsonb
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
            generation = state.generation + 1 WHERE singleton IS TRUE;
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
        previous_digest = active_pack.digest, generation = state.generation + 1 WHERE singleton IS TRUE;
    UPDATE htn_private.content_draft SET published_version = next_version WHERE id = draft.id;
    RETURN jsonb_build_object('version', next_version, 'generation', state.generation + 1);
END;
$$;
