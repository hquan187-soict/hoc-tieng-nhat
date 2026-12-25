-- One row per choice, newest value only: the lesson being studied and the items marked as known.
CREATE TABLE htn_private.course_choice (
    owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    key text NOT NULL,
    value jsonb NOT NULL,
    at bigint NOT NULL,
    revision bigint NOT NULL,
    PRIMARY KEY (owner_id, key),
    UNIQUE (owner_id, revision)
);
ALTER TABLE htn_private.course_choice ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON htn_private.course_choice FROM PUBLIC, anon, authenticated;
CREATE POLICY course_choice_owner ON htn_private.course_choice
    FOR ALL TO authenticated USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);

CREATE FUNCTION htn_private.valid_course_change(p_change jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE
    place jsonb;
BEGIN
    IF jsonb_typeof(p_change) IS DISTINCT FROM 'object'
        OR p_change - ARRAY['key','value','at'] <> '{}'::jsonb
        OR jsonb_typeof(p_change->'key') IS DISTINCT FROM 'string'
        OR jsonb_typeof(p_change->'at') IS DISTINCT FROM 'number'
        OR (p_change->>'at') !~ '^[0-9]{1,15}$' THEN
        RETURN false;
    END IF;
    IF p_change->>'key' ~ '^known:[A-Za-z0-9][A-Za-z0-9_-]{0,99}$' THEN
        RETURN coalesce(jsonb_typeof(p_change->'value') = 'boolean', false);
    END IF;
    place := p_change->'value';
    IF p_change->>'key' <> 'place' OR jsonb_typeof(place) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
    RETURN place ?& ARRAY['lesson','held'] AND place - ARRAY['lesson','held'] = '{}'::jsonb
        AND jsonb_typeof(place->'lesson') = 'number' AND (place->>'lesson') ~ '^[1-9][0-9]{0,3}$'
        AND (jsonb_typeof(place->'held') = 'null'
            OR jsonb_typeof(place->'held') = 'number' AND (place->>'held') ~ '^[1-9][0-9]{0,3}$');
END;
$$;
REVOKE ALL ON FUNCTION htn_private.valid_course_change(jsonb) FROM PUBLIC;

CREATE FUNCTION public.htn_course_exchange(p_cursor bigint, p_changes jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    owner uuid := auth.uid();
    clock bigint := (extract(epoch FROM clock_timestamp()) * 1000)::bigint;
    change jsonb;
    changed_at bigint;
    latest bigint;
    start bigint := p_cursor;
    stop bigint;
    page jsonb;
BEGIN
    IF owner IS NULL OR public.htn_account_access() IS NULL THEN
        RAISE insufficient_privilege;
    END IF;
    IF p_cursor IS NULL OR p_cursor < 0 OR jsonb_typeof(p_changes) IS DISTINCT FROM 'array' OR
        jsonb_array_length(p_changes) > 200 THEN
        RAISE invalid_parameter_value;
    END IF;
    -- Serializes writes for one account, so revisions stay unique and in order.
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('course:' || owner::text, 0));
    SELECT coalesce(max(revision), 0) INTO latest FROM htn_private.course_choice WHERE owner_id = owner;
    -- A device can be ahead of a server that was restored from an older backup.
    IF start > latest THEN start := 0; END IF;
    FOR change IN SELECT value FROM jsonb_array_elements(p_changes) LOOP
        IF NOT htn_private.valid_course_change(change) THEN RAISE invalid_parameter_value; END IF;
        changed_at := (change->>'at')::bigint;
        -- The same allowance as reviews. A wrong device clock must not lock out the other devices.
        IF changed_at > clock + 300000 THEN changed_at := clock; END IF;
        INSERT INTO htn_private.course_choice AS stored (owner_id, key, value, at, revision)
            VALUES (owner, change->>'key', change->'value', changed_at, latest + 1)
            ON CONFLICT (owner_id, key) DO UPDATE
                SET value = excluded.value, at = excluded.at, revision = excluded.revision
                WHERE excluded.at > stored.at;
        IF FOUND THEN latest := latest + 1; END IF;
    END LOOP;
    SELECT coalesce(max(revision), start),
        coalesce(jsonb_agg(jsonb_build_object('key', key, 'value', value, 'at', at) ORDER BY revision), '[]'::jsonb)
        INTO stop, page
        FROM (SELECT revision, key, value, at FROM htn_private.course_choice
            WHERE owner_id = owner AND revision > start ORDER BY revision LIMIT 500) rows;
    RETURN jsonb_build_object('cursor', stop, 'more', stop < latest, 'changes', page);
END;
$$;
REVOKE ALL ON FUNCTION public.htn_course_exchange(bigint, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.htn_course_exchange(bigint, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.htn_data_export() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    caller uuid := auth.uid();
BEGIN
    IF public.htn_account_access() NOT IN ('owner','admin') OR public.htn_account_access() IS NULL THEN
        RAISE insufficient_privilege;
    END IF;
    RETURN jsonb_build_object(
        'account', (SELECT jsonb_build_object('id', id, 'email', email, 'createdAt', created_at) FROM auth.users WHERE id = caller),
        'devices', (SELECT coalesce(jsonb_agg(device.id ORDER BY device.id), '[]'::jsonb)
            FROM public.sync_device device WHERE owner_id = caller),
        'reviewJournal', (SELECT coalesce(jsonb_agg(journal.change ORDER BY position), '[]'::jsonb)
            FROM public.review_journal journal WHERE owner_id = caller),
        'notebook', (SELECT coalesce(jsonb_agg(note.payload ORDER BY sequence), '[]'::jsonb)
            FROM htn_private.notebook_operation note WHERE owner_id = caller),
        'course', (SELECT coalesce(jsonb_agg(jsonb_build_object('key', choice.key, 'value', choice.value, 'at', choice.at)
            ORDER BY choice.key), '[]'::jsonb) FROM htn_private.course_choice choice WHERE owner_id = caller),
        'feedback', (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'message', message, 'item', item_id,
            'version', item_version, 'replyEmail', reply_email, 'at', created_at) ORDER BY created_at, id), '[]'::jsonb)
            FROM htn_private.community_feedback WHERE owner_id = caller)
    );
END;
$$;
