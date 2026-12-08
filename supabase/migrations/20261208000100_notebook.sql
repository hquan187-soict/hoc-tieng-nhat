CREATE TABLE htn_private.notebook_operation (
    owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    sequence bigint NOT NULL,
    operation_id uuid NOT NULL,
    payload jsonb NOT NULL,
    PRIMARY KEY (owner_id, sequence),
    UNIQUE (owner_id, operation_id)
);
ALTER TABLE htn_private.notebook_operation ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON htn_private.notebook_operation FROM PUBLIC, anon, authenticated;
CREATE POLICY notebook_owner ON htn_private.notebook_operation
    FOR ALL TO authenticated USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);

CREATE FUNCTION public.htn_notebook_exchange(p_cursor bigint, p_operations jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    owner uuid := auth.uid();
    operation jsonb;
    identifier uuid;
    prior jsonb;
    position bigint;
    result jsonb;
BEGIN
    IF owner IS NULL OR public.htn_account_access() IS NULL THEN
        RAISE insufficient_privilege;
    END IF;
    IF p_cursor IS NULL OR p_cursor < 0 OR jsonb_typeof(p_operations) IS DISTINCT FROM 'array' OR
        jsonb_array_length(p_operations) > 20 OR octet_length(p_operations::text) > 524288 THEN
        RAISE invalid_parameter_value;
    END IF;
    -- Serializes writes and acknowledgments for one account, including an empty notebook.
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('notebook:' || owner::text, 0));
    SELECT coalesce(max(sequence), 0) INTO position FROM htn_private.notebook_operation WHERE owner_id = owner;
    IF p_cursor > position THEN RAISE invalid_parameter_value; END IF;
    FOR operation IN SELECT value FROM jsonb_array_elements(p_operations) LOOP
        IF jsonb_typeof(operation) IS DISTINCT FROM 'object'
            OR jsonb_typeof(operation->'id') IS DISTINCT FROM 'string'
            OR jsonb_typeof(operation->'at') IS DISTINCT FROM 'number'
            OR (operation->>'at') !~ '^[0-9]{1,15}$' THEN
            RAISE invalid_parameter_value;
        END IF;
        identifier := (operation->>'id')::uuid;
        IF identifier::text <> operation->>'id' THEN RAISE invalid_parameter_value; END IF;
        CASE operation->>'kind'
        WHEN 'folder' THEN
            IF NOT operation ?& ARRAY['parent', 'name']
                OR operation - ARRAY['kind','id','at','parent','name'] <> '{}'::jsonb
                OR jsonb_typeof(operation->'name') IS DISTINCT FROM 'string'
                OR length(btrim(operation->>'name')) NOT BETWEEN 1 AND 100
                OR (operation->>'parent') IS NOT NULL AND (operation->>'parent') <> ((operation->>'parent')::uuid)::text
            THEN RAISE invalid_parameter_value; END IF;
        WHEN 'note' THEN
            IF NOT operation ?& ARRAY['title','body','folder','base','noteId','deleted']
                OR operation - ARRAY['kind','id','at','title','body','folder','base','noteId','deleted','previous'] <> '{}'::jsonb
                OR jsonb_typeof(operation->'title') IS DISTINCT FROM 'string'
                OR length(btrim(operation->>'title')) NOT BETWEEN 1 AND 160
                OR jsonb_typeof(operation->'body') IS DISTINCT FROM 'string'
                OR length(operation->>'body') > 16000
                OR jsonb_typeof(operation->'deleted') IS DISTINCT FROM 'boolean'
                OR jsonb_typeof(operation->'noteId') IS DISTINCT FROM 'string'
                OR (operation->>'noteId') <> ((operation->>'noteId')::uuid)::text
                OR (operation->>'folder') IS NOT NULL AND (operation->>'folder') <> ((operation->>'folder')::uuid)::text
                OR (operation->>'base') IS NOT NULL AND (operation->>'base') <> ((operation->>'base')::uuid)::text
            THEN RAISE invalid_parameter_value; END IF;
            IF operation ? 'previous' AND (
                jsonb_typeof(operation->'previous') IS DISTINCT FROM 'object'
                OR NOT (operation->'previous') ?& ARRAY['title','body','folder']
                OR (operation->'previous') - ARRAY['title','body','folder'] <> '{}'::jsonb
                OR jsonb_typeof(operation->'previous'->'title') IS DISTINCT FROM 'string'
                OR length(operation->'previous'->>'title') > 160
                OR jsonb_typeof(operation->'previous'->'body') IS DISTINCT FROM 'string'
                OR length(operation->'previous'->>'body') > 16000
                OR (operation->'previous'->>'folder') IS NOT NULL AND
                    (operation->'previous'->>'folder') <> ((operation->'previous'->>'folder')::uuid)::text
            ) THEN RAISE invalid_parameter_value; END IF;
        ELSE RAISE invalid_parameter_value;
        END CASE;
        SELECT payload INTO prior FROM htn_private.notebook_operation WHERE owner_id = owner AND operation_id = identifier;
        IF FOUND THEN
            IF prior <> operation THEN RAISE unique_violation; END IF;
        ELSE
            position := position + 1;
            INSERT INTO htn_private.notebook_operation VALUES (owner, position, identifier, operation);
        END IF;
    END LOOP;
    SELECT jsonb_build_object('cursor', coalesce(max(sequence), p_cursor),
        'operations', coalesce(jsonb_agg(payload ORDER BY sequence), '[]'::jsonb))
        INTO result
        FROM (SELECT sequence, payload FROM htn_private.notebook_operation
            WHERE owner_id = owner AND sequence > p_cursor ORDER BY sequence LIMIT 50) page;
    RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.htn_notebook_exchange(bigint, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.htn_notebook_exchange(bigint, jsonb) TO authenticated;
