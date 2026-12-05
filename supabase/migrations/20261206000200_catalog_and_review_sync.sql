CREATE TABLE public.release_knowledge_item (
    version integer NOT NULL REFERENCES public.content_release(version),
    item_id text NOT NULL REFERENCES public.knowledge_item(id),
    display_text text NOT NULL CHECK (length(btrim(display_text)) > 0),
    readings text[] NOT NULL DEFAULT '{}',
    formation text,
    jlpt_level text CHECK (jlpt_level IN ('N5', 'N4', 'N3')),
    source_id text NOT NULL REFERENCES public.source(id),
    PRIMARY KEY (version, item_id)
);

CREATE TABLE public.sync_device (
    id uuid PRIMARY KEY,
    owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    UNIQUE (owner_id, id)
);

CREATE TABLE public.review_event (
    owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    id uuid NOT NULL,
    device_id uuid NOT NULL,
    device_sequence bigint NOT NULL CHECK (device_sequence BETWEEN 1 AND 9007199254740991),
    content_version integer NOT NULL,
    memory_unit_id text NOT NULL,
    body jsonb NOT NULL,
    PRIMARY KEY (owner_id, id),
    UNIQUE (owner_id, device_id, device_sequence),
    FOREIGN KEY (owner_id, device_id) REFERENCES public.sync_device(owner_id, id),
    FOREIGN KEY (content_version, memory_unit_id) REFERENCES public.release_memory_unit(version, unit_id)
);

CREATE TABLE public.review_journal (
    owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    position bigint NOT NULL CHECK (position > 0),
    change_id uuid NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
    cursor uuid NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
    recorded_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp(),
    change jsonb NOT NULL,
    PRIMARY KEY (owner_id, position),
    UNIQUE (owner_id, change_id),
    UNIQUE (owner_id, cursor)
);

ALTER TABLE public.release_knowledge_item ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sync_device ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.review_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.review_journal ENABLE ROW LEVEL SECURITY;

CREATE POLICY owner_reads_devices ON public.sync_device FOR SELECT TO authenticated USING (owner_id = (SELECT auth.uid()));
CREATE POLICY owner_reads_events ON public.review_event FOR SELECT TO authenticated USING (owner_id = (SELECT auth.uid()));
CREATE POLICY owner_reads_journal ON public.review_journal FOR SELECT TO authenticated USING (owner_id = (SELECT auth.uid()));

REVOKE ALL ON public.release_knowledge_item, public.sync_device, public.review_event, public.review_journal
FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.sync_device, public.review_event, public.review_journal TO authenticated;

CREATE FUNCTION public.htn_sync_push(p_device_id uuid, p_batch_id uuid, p_events jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    caller uuid := auth.uid();
    item jsonb;
    event_id uuid;
    prior public.review_event%ROWTYPE;
    next_position bigint;
    valid boolean;
    rejection text;
    payload jsonb;
    accepted jsonb := '[]'::jsonb;
    duplicates jsonb := '[]'::jsonb;
    rejected jsonb := '[]'::jsonb;
    uuid_pattern constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
    IF caller IS NULL THEN
        RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
    END IF;
    IF p_device_id IS NULL OR p_batch_id IS NULL OR pg_catalog.jsonb_typeof(p_events) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Invalid batch' USING ERRCODE = '22023';
    END IF;
    IF pg_catalog.jsonb_array_length(p_events) NOT BETWEEN 1 AND 20
        OR pg_catalog.octet_length(p_events::text) > 131072
        OR EXISTS (
            SELECT 1 FROM pg_catalog.jsonb_array_elements(p_events) e
            WHERE pg_catalog.jsonb_typeof(e->'eventId') IS DISTINCT FROM 'string'
               OR NOT ((e->>'eventId') ~* uuid_pattern)
        )
        OR EXISTS (
            SELECT 1 FROM pg_catalog.jsonb_array_elements(p_events) e
            GROUP BY pg_catalog.lower(e->>'eventId') HAVING count(*) > 1
        ) THEN
        RAISE EXCEPTION 'Invalid batch' USING ERRCODE = '22023';
    END IF;

    -- Serialize position allocation and writes for this authenticated owner.
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(caller::text, 0));
    INSERT INTO public.sync_device (id, owner_id) VALUES (p_device_id, caller) ON CONFLICT (id) DO NOTHING;
    IF NOT EXISTS (SELECT 1 FROM public.sync_device WHERE id = p_device_id AND owner_id = caller) THEN
        RAISE EXCEPTION 'Device inaccessible' USING ERRCODE = '42501';
    END IF;
    SELECT COALESCE(max(position), 0) + 1 INTO next_position FROM public.review_journal WHERE owner_id = caller;

    FOR item IN SELECT value FROM pg_catalog.jsonb_array_elements(p_events) LOOP
        event_id := (item->>'eventId')::uuid;
        rejection := NULL;
        SELECT * INTO prior FROM public.review_event WHERE owner_id = caller AND id = event_id;
        IF FOUND THEN
            IF prior.device_id = p_device_id AND prior.body = item THEN
                duplicates := duplicates || pg_catalog.jsonb_build_array(item->>'eventId');
                CONTINUE;
            END IF;
            rejection := 'CONFLICT';
        ELSIF item->'schemaVersion' IS DISTINCT FROM '1'::jsonb THEN
            rejection := 'UNSUPPORTED_VERSION';
        ELSE
            valid := COALESCE(
                item - ARRAY['schemaVersion','eventId','type','memoryUnitId','deviceSequence','occurredAt',
                    'schedulerConfigId','contentVersion','outcome','rating','hintLevel','responseTimeMs'] = '{}'::jsonb
                AND item->>'type' = 'review.completed'
                AND pg_catalog.jsonb_typeof(item->'memoryUnitId') = 'string' AND length(item->>'memoryUnitId') > 0
                AND item @? 'strict $.deviceSequence ? (@.type() == "number" && @ == @.floor() && @ >= 1 && @ <= 9007199254740991)'
                AND pg_catalog.jsonb_typeof(item->'occurredAt') = 'string'
                AND (item->>'occurredAt') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$'
                AND pg_catalog.pg_input_is_valid(item->>'occurredAt', 'timestamp with time zone')
                AND pg_catalog.jsonb_typeof(item->'schedulerConfigId') = 'string' AND (item->>'schedulerConfigId') ~* uuid_pattern
                AND item @? 'strict $.contentVersion ? (@.type() == "number" && @ == @.floor() && @ >= 1 && @ <= 2147483647)'
                AND item->>'outcome' IN ('correct_independent','correct_assisted','incorrect','skipped','ungradable')
                AND (NOT item ? 'rating' OR item->'rating' IN ('null'::jsonb, '1'::jsonb, '2'::jsonb, '3'::jsonb, '4'::jsonb))
                AND (NOT item ? 'hintLevel' OR item @? 'strict $.hintLevel ? (@.type() == "number" && @ == @.floor() && @ >= 0 && @ <= 2147483647)')
                AND (NOT item ? 'responseTimeMs' OR item @? 'strict $.responseTimeMs ? (@.type() == "number" && @ == @.floor() && @ >= 0 && @ <= 2147483647)'),
                false
            );
            IF NOT valid THEN
                rejection := 'INVALID_EVENT';
            ELSE
                BEGIN
                    INSERT INTO public.review_event (owner_id, id, device_id, device_sequence, content_version, memory_unit_id, body)
                    VALUES (caller, event_id, p_device_id, (item->>'deviceSequence')::numeric::bigint,
                        (item->>'contentVersion')::numeric::integer, item->>'memoryUnitId', item);
                    payload := pg_catalog.jsonb_build_object('type', 'review.completed', 'deviceId', p_device_id, 'event', item);
                    IF (item->>'occurredAt')::timestamptz > pg_catalog.transaction_timestamp() + interval '5 minutes' THEN
                        payload := payload || '{"clockSkew":"future"}'::jsonb;
                    END IF;
                    INSERT INTO public.review_journal (owner_id, position, change) VALUES (caller, next_position, payload);
                    next_position := next_position + 1;
                    accepted := accepted || pg_catalog.jsonb_build_array(item->>'eventId');
                EXCEPTION
                    WHEN unique_violation THEN rejection := 'CONFLICT';
                    WHEN foreign_key_violation OR check_violation OR numeric_value_out_of_range THEN rejection := 'INVALID_EVENT';
                END;
            END IF;
        END IF;
        IF rejection IS NOT NULL THEN
            rejected := rejected || pg_catalog.jsonb_build_array(
                pg_catalog.jsonb_build_object('eventId', item->>'eventId', 'code', rejection));
        END IF;
    END LOOP;

    RETURN pg_catalog.jsonb_build_object('accepted', accepted, 'duplicates', duplicates, 'rejected', rejected);
END;
$$;

CREATE FUNCTION public.htn_sync_read(p_cursor uuid DEFAULT NULL, p_snapshot boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
    caller uuid := auth.uid();
    after_position bigint := 0;
    recorded timestamptz;
    tail_position bigint;
    fetch_count integer := CASE WHEN p_snapshot THEN 2000 ELSE 50 END;
    fetched integer;
    snapshot_rows bigint;
    payload_bytes bigint;
    changes jsonb;
    next_cursor uuid;
BEGIN
    IF caller IS NULL THEN
        RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
    END IF;
    SELECT COALESCE(max(position), 0) INTO tail_position FROM public.review_journal WHERE owner_id = caller;
    IF p_cursor IS NOT NULL THEN
        SELECT position, recorded_at INTO after_position, recorded FROM public.review_journal
        WHERE owner_id = caller AND cursor = p_cursor;
        IF NOT FOUND THEN RETURN '{"code":"INVALID_CURSOR"}'::jsonb; END IF;
        -- A complete snapshot can always resume at its tail, regardless of age.
        IF after_position < tail_position AND recorded < pg_catalog.transaction_timestamp() - interval '30 days' THEN
            RETURN '{"code":"CURSOR_EXPIRED"}'::jsonb;
        END IF;
    END IF;

    IF p_snapshot THEN
        IF p_cursor IS NOT NULL THEN
            RAISE EXCEPTION 'Invalid snapshot cursor' USING ERRCODE = '22023';
        END IF;
        SELECT count(*), COALESCE(sum(pg_catalog.octet_length(change::text)), 0)
        INTO snapshot_rows, payload_bytes FROM (
            SELECT change FROM public.review_journal WHERE owner_id = caller
            ORDER BY position LIMIT fetch_count + 1
        ) AS bounded;
        IF snapshot_rows > fetch_count OR payload_bytes > 2097152 THEN
            RETURN '{"code":"SNAPSHOT_UNAVAILABLE"}'::jsonb;
        END IF;
    END IF;

    WITH entries AS (
        SELECT position, change_id, cursor, change
        FROM public.review_journal WHERE owner_id = caller AND position > after_position
        ORDER BY position LIMIT fetch_count + 1
    ), chained AS (
        SELECT *, lag(cursor, 1, p_cursor) OVER (ORDER BY position) AS previous
        FROM entries ORDER BY position LIMIT fetch_count
    )
    SELECT (SELECT count(*) FROM entries),
        COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('changeId', change_id,
            'previousCursor', previous, 'cursor', cursor, 'change', change) ORDER BY position), '[]'::jsonb)
    INTO fetched, changes FROM chained;
    next_cursor := COALESCE((changes->-1->>'cursor')::uuid, p_cursor);

    IF p_snapshot THEN
        RETURN pg_catalog.jsonb_build_object('schemaVersion', 1, 'changes', changes, 'cursor', next_cursor);
    END IF;
    RETURN pg_catalog.jsonb_build_object('schemaVersion', 1, 'fromCursor', p_cursor, 'changes', changes,
        'nextCursor', next_cursor, 'hasMore', fetched > fetch_count);
END;
$$;

REVOKE ALL ON FUNCTION public.htn_sync_push(uuid, uuid, jsonb), public.htn_sync_read(uuid, boolean)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.htn_sync_push(uuid, uuid, jsonb), public.htn_sync_read(uuid, boolean)
TO authenticated;
