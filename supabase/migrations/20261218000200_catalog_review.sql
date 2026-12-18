CREATE FUNCTION htn_private.register_catalog(next_version integer, p_entries jsonb) RETURNS void
LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
    item jsonb;
    sense jsonb;
    related text;
    item_id text;
    sense_id text;
    unit_id text;
    source_id text;
    revision_id text;
BEGIN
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
END;
$$;
REVOKE ALL ON FUNCTION htn_private.register_catalog(integer,jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION htn_private.build_content_release(p_entries jsonb) RETURNS integer
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
    next_version integer;
BEGIN
    SELECT COALESCE(max(version), 0) + 1 INTO next_version FROM public.content_release;
    PERFORM htn_private.register_catalog(next_version, p_entries);
    INSERT INTO htn_private.content_pack(version, payload, digest)
    SELECT next_version, body, encode(sha256(convert_to(body, 'UTF8')), 'hex')
    FROM (SELECT jsonb_build_object('schemaVersion', 1, 'version', next_version, 'entries', p_entries)::text AS body) pack;
    RETURN next_version;
END;
$$;

-- V2 publication and the foreign keys for offline reviews commit together.
CREATE FUNCTION htn_private.register_v2_catalog() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    PERFORM htn_private.register_catalog(NEW.version, (
        SELECT jsonb_agg(e)
        FROM jsonb_array_elements(NEW.manifest->'packs') ref
        JOIN htn_private.content_v2_blob b ON b.kind = 'pack' AND b.digest = ref->>'sha256'
        CROSS JOIN LATERAL jsonb_array_elements(convert_from(b.body, 'UTF8')::jsonb->'entries') e
    ));
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION htn_private.register_v2_catalog() FROM PUBLIC;
CREATE TRIGGER register_v2_catalog AFTER INSERT ON htn_private.content_v2_release
FOR EACH ROW WHEN (NEW.manifest->'fixture' = 'false'::jsonb)
EXECUTE FUNCTION htn_private.register_v2_catalog();

CREATE OR REPLACE FUNCTION htn_private.check_exercise_target() RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
    revision text := NEW.body->>'questionRevisionId';
BEGIN
    IF revision LIKE 'p06-%' AND NOT EXISTS (
        SELECT 1 FROM htn_private.content_pack p
        CROSS JOIN LATERAL jsonb_array_elements(p.payload::jsonb->'entries') e
        CROSS JOIN LATERAL jsonb_array_elements(e->'questions') q
        WHERE p.version = NEW.content_version AND q->>'unitId' = NEW.memory_unit_id
          AND revision = 'p06-' || p.version || '-' || (q->>'id')
          AND NEW.body->>'mode' = CASE WHEN q->>'kind' IN ('listening','pair','context') THEN 'recognition' ELSE 'recall' END
    ) AND NOT EXISTS (
        SELECT 1 FROM htn_private.content_v2_release r
        CROSS JOIN LATERAL jsonb_array_elements(r.manifest->'packs') ref
        JOIN htn_private.content_v2_blob b ON b.kind = 'pack' AND b.digest = ref->>'sha256'
        CROSS JOIN LATERAL jsonb_array_elements(convert_from(b.body, 'UTF8')::jsonb->'entries') e
        CROSS JOIN LATERAL jsonb_array_elements(e->'questions') q
        WHERE r.version = NEW.content_version AND r.manifest->'fixture' = 'false'::jsonb
          AND q->>'unitId' = NEW.memory_unit_id
          AND revision = 'p06-' || r.version || '-' || (q->>'id')
          AND NEW.body->>'mode' = CASE WHEN q->>'kind' IN ('listening','pair','context') THEN 'recognition' ELSE 'recall' END
    ) THEN
        RAISE EXCEPTION 'Question revision or target is invalid' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
