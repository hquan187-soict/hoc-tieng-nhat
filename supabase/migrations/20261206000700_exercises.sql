ALTER FUNCTION htn_private.valid_content_entries(jsonb) RENAME TO valid_knowledge_entries;

CREATE FUNCTION htn_private.answer_key(value text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = ''
AS $$ SELECT lower(btrim(regexp_replace(normalize(value, NFKC), '[[:space:]]+', ' ', 'g'))) $$;

CREATE FUNCTION htn_private.valid_content_entries(entries jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = ''
AS $$
DECLARE
    item jsonb;
    q jsonb;
    ids text[] := '{}';
    kind text;
    template text;
    key text;
BEGIN
    IF jsonb_typeof(entries) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
    IF octet_length(entries::text) > 500000 OR NOT htn_private.valid_knowledge_entries(
        (SELECT jsonb_agg(value - 'questions' ORDER BY n) FROM jsonb_array_elements(entries) WITH ORDINALITY AS e(value, n))
    ) THEN RETURN false; END IF;
    FOR item IN SELECT value FROM jsonb_array_elements(entries) WHERE value ? 'questions' LOOP
        IF jsonb_typeof(item->'questions') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
        IF jsonb_array_length(item->'questions') > 24 THEN RETURN false; END IF;
        FOR q IN SELECT value FROM jsonb_array_elements(item->'questions') LOOP
            IF jsonb_typeof(q) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
            kind := q->>'kind';
            key := q->>'id';
            template := q->>'template';
            IF NOT COALESCE(
                q - ARRAY['id','unitId','kind','prompt','answers','explanation','hints','choices','tokens','audio','template'] = '{}'::jsonb
                AND jsonb_typeof(q->'id') = 'string' AND key ~ '^[a-z0-9][a-z0-9-]{0,63}$'
                AND NOT (key = ANY(ids))
                AND EXISTS (SELECT 1 FROM jsonb_array_elements(item->'senses') s WHERE s->'unitId' = q->'unitId')
                AND kind IN ('jp-vn','vn-jp','kana','listening','dictation','cloze','conjugation','pair','reorder','correction','context')
                AND htn_private.valid_content_strings(jsonb_build_array(q->'prompt', q->'explanation'), 2, 500)
                AND htn_private.valid_content_strings(q->'answers', 8, 500)
                AND htn_private.valid_content_strings(q->'hints', 2, 500), false
            ) THEN RETURN false; END IF;
            IF jsonb_array_length(q->'answers') < 1 OR jsonb_array_length(q->'hints') <> 2 OR EXISTS (
                SELECT 1 FROM jsonb_array_elements_text(q->'answers') a GROUP BY htn_private.answer_key(a) HAVING count(*) > 1
            ) THEN RETURN false; END IF;
            IF kind IN ('listening','pair','context') THEN
                IF NOT htn_private.valid_content_strings(q->'choices', 8, 500) THEN RETURN false; END IF;
                IF jsonb_array_length(q->'choices') < 2
                    OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(q->'choices') c GROUP BY htn_private.answer_key(c) HAVING count(*) > 1)
                    OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(q->'answers') a
                        WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(q->'choices') c
                            WHERE htn_private.answer_key(a) = htn_private.answer_key(c)))
                    THEN RETURN false; END IF;
            ELSIF q ? 'choices' THEN RETURN false;
            END IF;
            IF kind = 'reorder' THEN
                IF NOT htn_private.valid_content_strings(q->'tokens', 12, 500) THEN RETURN false; END IF;
                IF jsonb_array_length(q->'tokens') < 2
                    OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(q->'tokens') t WHERE t ~ '[[:space:]]')
                    OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(q->'answers') a WHERE
                        (SELECT array_agg(t ORDER BY t COLLATE "C") FROM unnest(string_to_array(a, ' ')) t)
                        IS DISTINCT FROM (SELECT array_agg(t ORDER BY t COLLATE "C") FROM jsonb_array_elements_text(q->'tokens') t))
                    THEN RETURN false; END IF;
            ELSIF q ? 'tokens' THEN RETURN false;
            END IF;
            IF kind IN ('dictation','listening') THEN
                IF NOT htn_private.valid_content_strings(jsonb_build_array(q->'audio'), 1, 500) THEN RETURN false; END IF;
            ELSIF q ? 'audio' THEN RETURN false;
            END IF;
            IF q ? 'template' AND NOT COALESCE(
                (template = 'recall' AND kind = 'vn-jp' AND q->'answers'->>0 = item->>'text')
                OR (template = 'polite-negative' AND kind = 'conjugation' AND right(item->>'text', 2) = 'ます'
                    AND q->'answers'->>0 = left(item->>'text', -2) || 'ません'), false
            ) THEN RETURN false; END IF;
            ids := array_append(ids, key);
        END LOOP;
    END LOOP;
    RETURN true;
END;
$$;

CREATE FUNCTION public.htn_content_pack(p_version integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
    SELECT jsonb_build_object('schemaVersion', 1, 'generation', state.generation,
        'version', pack.version, 'bytes', octet_length(pack.payload), 'sha256', pack.digest, 'payload', pack.payload,
        'invalidQuestionRevisions', COALESCE((
            SELECT jsonb_agg(i.revision_id ORDER BY i.revision_id)
            FROM jsonb_array_elements(pack.payload::jsonb->'entries') e
            CROSS JOIN LATERAL jsonb_array_elements(e->'questions') q
            JOIN htn_private.invalid_question_revision i
                ON i.revision_id = 'p06-' || p_version || '-' || (q->>'id')
        ), '[]'::jsonb))
    FROM htn_private.content_state state CROSS JOIN htn_private.content_pack pack
    WHERE pack.version = p_version
$$;

CREATE OR REPLACE FUNCTION public.htn_content_pack() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
    SELECT public.htn_content_pack(state.active) FROM htn_private.content_state state
$$;

CREATE FUNCTION htn_private.check_exercise_target() RETURNS trigger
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
    ) THEN
        RAISE EXCEPTION 'Question revision or target is invalid' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER check_exercise_target BEFORE INSERT ON public.review_event
FOR EACH ROW EXECUTE FUNCTION htn_private.check_exercise_target();

CREATE FUNCTION htn_private.check_exercise_invalidation() RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
    IF NEW.revision_id LIKE 'p06-%' AND NOT EXISTS (
        SELECT 1 FROM htn_private.content_pack p
        CROSS JOIN LATERAL jsonb_array_elements(p.payload::jsonb->'entries') e
        CROSS JOIN LATERAL jsonb_array_elements(e->'questions') q
        WHERE p.version::text = split_part(NEW.revision_id, '-', 2)
          AND NEW.revision_id = 'p06-' || p.version || '-' || (q->>'id')
    ) THEN
        RAISE EXCEPTION 'Question revision was not published' USING ERRCODE = '22023';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER check_exercise_invalidation BEFORE INSERT ON htn_private.invalid_question_revision
FOR EACH ROW EXECUTE FUNCTION htn_private.check_exercise_invalidation();

REVOKE ALL ON FUNCTION public.htn_content_pack(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.htn_content_pack(integer) TO anon, authenticated;
