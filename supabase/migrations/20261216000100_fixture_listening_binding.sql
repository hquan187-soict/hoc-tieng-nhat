-- Local fixture only. Keep the existing pack, media, source and projected-set checks.
ALTER FUNCTION htn_private.content_v2_validate(jsonb) RENAME TO content_v2_validate_payload;
CREATE FUNCTION htn_private.content_v2_validate(m jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
    checked jsonb := htn_private.content_v2_validate_payload(m);
    v integer;
    expected jsonb;
BEGIN
    IF checked IS NULL THEN RETURN NULL; END IF;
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
REVOKE ALL ON FUNCTION htn_private.content_v2_validate(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION htn_private.content_v2_validate_payload(jsonb) FROM PUBLIC;
