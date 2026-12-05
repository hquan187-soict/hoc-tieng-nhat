CREATE TABLE public.scheduler_config (
    owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    id uuid NOT NULL,
    retention numeric NOT NULL CHECK (retention BETWEEN 0.70 AND 0.97 AND retention = round(retention, 2)),
    weights jsonb,
    PRIMARY KEY (owner_id, id)
);

CREATE TABLE public.review_invalidation (
    owner_id uuid NOT NULL,
    target_event_id uuid NOT NULL,
    reason text NOT NULL CHECK (reason IN ('undo', 'content_error')),
    PRIMARY KEY (owner_id, target_event_id),
    FOREIGN KEY (owner_id, target_event_id) REFERENCES public.review_event(owner_id, id) ON DELETE CASCADE
);

CREATE TABLE htn_private.invalid_question_revision (
    revision_id text PRIMARY KEY,
    actor uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    marked_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);

ALTER TABLE public.scheduler_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.review_invalidation ENABLE ROW LEVEL SECURITY;
ALTER TABLE htn_private.invalid_question_revision ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.scheduler_config, public.review_invalidation FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.scheduler_config, public.review_invalidation TO authenticated;
CREATE POLICY owner_reads_scheduler_config ON public.scheduler_config FOR SELECT TO authenticated
USING (owner_id = (SELECT auth.uid()) AND (SELECT public.htn_account_access()) IS NOT NULL);
CREATE POLICY owner_reads_review_invalidation ON public.review_invalidation FOR SELECT TO authenticated
USING (owner_id = (SELECT auth.uid()) AND (SELECT public.htn_account_access()) IS NOT NULL);

CREATE INDEX review_event_question_revision ON public.review_event ((body->>'questionRevisionId'))
WHERE body ? 'questionRevisionId';
CREATE INDEX review_journal_review_id ON public.review_journal (owner_id, lower(change->'event'->>'eventId'))
WHERE change->>'type' = 'review.completed';

CREATE FUNCTION htn_private.rated_recall(event jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = ''
AS $$
    SELECT COALESCE(
        COALESCE(event->>'mode', 'recall') = 'recall' AND (
          (event->>'outcome' = 'correct_independent' AND event->'rating' IN ('2'::jsonb, '3'::jsonb, '4'::jsonb))
          OR (event->>'outcome' = 'incorrect' AND event->'rating' = '1'::jsonb)
        ), false)
$$;

-- Caller holds the same owner lock used by Push.
CREATE FUNCTION htn_private.append_review_invalidation(p_owner uuid, p_event uuid, p_reason text) RETURNS boolean
LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
    INSERT INTO public.review_invalidation VALUES (p_owner, p_event, p_reason) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN false; END IF;
    INSERT INTO public.review_journal (owner_id, position, change)
    SELECT p_owner, COALESCE(max(position), 0) + 1,
        jsonb_build_object('type', 'review.invalidated', 'targetEventId', p_event, 'reason', p_reason)
    FROM public.review_journal WHERE owner_id = p_owner;
    RETURN true;
END;
$$;

CREATE FUNCTION htn_private.valid_fsrs_weights(weights jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = ''
AS $$
DECLARE
    idx integer;
    value jsonb;
    ranges numeric[][] := ARRAY[[.001,100],[.001,100],[.001,100],[.001,100],[1,10],[.001,4],[.001,4],[.001,.75],
        [0,4.5],[0,.8],[.001,3.5],[.001,5],[.001,.25],[.001,.9],[0,4],[0,1],[1,6],[0,2],[0,2],[.01,.8],[.1,.8]];
BEGIN
    IF jsonb_typeof(weights) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
    IF jsonb_array_length(weights) <> 21 THEN RETURN false; END IF;
    FOR idx IN 1..21 LOOP
        value := weights->(idx - 1);
        IF jsonb_typeof(value) <> 'number' THEN RETURN false; END IF;
        IF (value #>> '{}')::numeric NOT BETWEEN ranges[idx][1] AND ranges[idx][2] THEN RETURN false; END IF;
    END LOOP;
    RETURN true;
END;
$$;

CREATE FUNCTION public.htn_memory_configure(p_id uuid, p_retention numeric, p_weights jsonb DEFAULT NULL,
    p_base_cursor uuid DEFAULT NULL, p_confirmed boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    caller uuid := auth.uid();
    prior public.scheduler_config%ROWTYPE;
    applied_weights jsonb;
    tail uuid;
    observations bigint;
BEGIN
    IF public.htn_account_access() IS NULL THEN RAISE EXCEPTION 'Account inaccessible' USING ERRCODE = '42501'; END IF;
    IF p_id IS NULL OR p_id = '00000000-0000-4000-8000-000000000006'::uuid OR p_retention IS NULL
       OR p_retention NOT BETWEEN 0.70 AND 0.97 OR p_retention <> round(p_retention, 2)
       OR (p_weights IS NOT NULL AND NOT htn_private.valid_fsrs_weights(p_weights)) THEN
        RETURN '{"code":"INVALID_CONFIG"}'::jsonb;
    END IF;
    IF p_weights IS NOT NULL AND p_confirmed IS DISTINCT FROM true THEN RETURN '{"code":"CONFIRMATION_REQUIRED"}'::jsonb; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(caller::text, 0));
    SELECT * INTO prior FROM public.scheduler_config WHERE owner_id = caller AND id = p_id;
    IF FOUND THEN
        IF prior.retention <> p_retention OR (p_weights IS NOT NULL AND prior.weights IS DISTINCT FROM p_weights) THEN
            RETURN '{"code":"CONFIG_CONFLICT"}'::jsonb;
        END IF;
        RETURN jsonb_strip_nulls(jsonb_build_object('configId', p_id, 'retention', p_retention, 'weights', prior.weights));
    END IF;
    IF p_weights IS NOT NULL THEN
        SELECT cursor INTO tail FROM public.review_journal WHERE owner_id = caller ORDER BY position DESC LIMIT 1;
        IF p_base_cursor IS NULL OR tail IS DISTINCT FROM p_base_cursor THEN RETURN '{"code":"STALE_OPTIMIZER_PREVIEW"}'::jsonb; END IF;
        SELECT COALESCE(sum(eligible - 1), 0) INTO observations
        FROM (
            SELECT count(*) eligible FROM public.review_event e
            JOIN public.review_journal j ON j.owner_id = e.owner_id AND j.change->>'type' = 'review.completed'
                AND lower(j.change->'event'->>'eventId') = e.id::text
            WHERE e.owner_id = caller AND htn_private.rated_recall(e.body)
                AND (j.change->>'clockSkew' IS NULL OR j.change ? 'effectiveAtMs')
                AND NOT EXISTS (SELECT 1 FROM public.review_invalidation i
                    WHERE i.owner_id = e.owner_id AND i.target_event_id = e.id)
            GROUP BY e.memory_unit_id
        ) AS counts;
        IF observations < 400 THEN RETURN '{"code":"INSUFFICIENT_HISTORY"}'::jsonb; END IF;
        applied_weights := p_weights;
    ELSE
        SELECT change->'weights' INTO applied_weights FROM public.review_journal
        WHERE owner_id = caller AND change->>'type' = 'scheduler.configured' ORDER BY position DESC LIMIT 1;
    END IF;
    INSERT INTO public.scheduler_config VALUES (caller, p_id, p_retention, applied_weights);
    INSERT INTO public.review_journal (owner_id, position, change)
    SELECT caller, COALESCE(max(position), 0) + 1,
        jsonb_strip_nulls(jsonb_build_object('type', 'scheduler.configured', 'configId', p_id,
            'retention', p_retention, 'weights', applied_weights))
    FROM public.review_journal WHERE owner_id = caller;
    RETURN jsonb_strip_nulls(jsonb_build_object('configId', p_id, 'retention', p_retention, 'weights', applied_weights));
END;
$$;

CREATE FUNCTION public.htn_memory_undo(p_event_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    caller uuid := auth.uid();
    latest uuid;
BEGIN
    IF public.htn_account_access() IS NULL THEN RAISE EXCEPTION 'Account inaccessible' USING ERRCODE = '42501'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(caller::text, 0));
    IF EXISTS (SELECT 1 FROM public.review_invalidation
               WHERE owner_id = caller AND target_event_id = p_event_id AND reason = 'undo') THEN
        RETURN jsonb_build_object('eventId', p_event_id);
    END IF;
    SELECT e.id INTO latest
    FROM public.review_event e
    JOIN public.review_journal j ON j.owner_id = e.owner_id AND j.change->>'type' = 'review.completed'
         AND lower(j.change->'event'->>'eventId') = e.id::text
    WHERE e.owner_id = caller AND htn_private.rated_recall(e.body)
      AND (j.change->>'clockSkew' IS NULL OR j.change ? 'effectiveAtMs')
      AND NOT EXISTS (SELECT 1 FROM public.review_invalidation i WHERE i.owner_id = e.owner_id AND i.target_event_id = e.id)
    ORDER BY COALESCE((j.change->>'effectiveAtMs')::numeric,
                      extract(epoch FROM regexp_replace(e.body->>'occurredAt', '(\.[0-9]{3})[0-9]+', '\1')::timestamptz) * 1000)
             DESC, e.id DESC
    LIMIT 1;
    IF latest IS NULL OR p_event_id IS DISTINCT FROM latest THEN RETURN '{"code":"NOT_LATEST_REVIEW"}'::jsonb; END IF;
    PERFORM htn_private.append_review_invalidation(caller, latest, 'undo');
    RETURN jsonb_build_object('eventId', latest);
END;
$$;

CREATE FUNCTION public.htn_memory_invalidate_question(p_revision text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    affected record;
    last_owner uuid;
    changed integer := 0;
BEGIN
    IF NOT public.htn_admin_check() THEN RAISE EXCEPTION 'Admin inaccessible' USING ERRCODE = '42501'; END IF;
    IF p_revision IS NULL OR p_revision !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$' THEN
        RETURN '{"code":"INVALID_QUESTION_REVISION"}'::jsonb;
    END IF;
    -- Revision locks always precede owner locks, including in Push.
    PERFORM pg_advisory_xact_lock(42, hashtext(p_revision));
    INSERT INTO htn_private.invalid_question_revision(revision_id, actor) VALUES (p_revision, auth.uid()) ON CONFLICT DO NOTHING;
    FOR affected IN SELECT owner_id, id FROM public.review_event
        WHERE body ? 'questionRevisionId' AND body->>'questionRevisionId' = p_revision ORDER BY owner_id, id
    LOOP
        IF last_owner IS DISTINCT FROM affected.owner_id THEN
            PERFORM pg_advisory_xact_lock(hashtextextended(affected.owner_id::text, 0));
            last_owner := affected.owner_id;
        END IF;
        IF htn_private.append_review_invalidation(affected.owner_id, affected.id, 'content_error') THEN
            changed := changed + 1;
        END IF;
    END LOOP;
    RETURN jsonb_build_object('invalidated', changed);
END;
$$;

REVOKE ALL ON FUNCTION public.htn_memory_configure(uuid, numeric, jsonb, uuid, boolean), public.htn_memory_undo(uuid),
    public.htn_memory_invalidate_question(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.htn_memory_configure(uuid, numeric, jsonb, uuid, boolean), public.htn_memory_undo(uuid),
    public.htn_memory_invalidate_question(text) TO authenticated;

-- Add P05 metadata and effective time to the existing immutable Push protocol.
CREATE OR REPLACE FUNCTION htn_private.htn_sync_push(p_device_id uuid, p_batch_id uuid, p_events jsonb) RETURNS jsonb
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
    revision text;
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

    FOR revision IN SELECT DISTINCT e->>'questionRevisionId' FROM jsonb_array_elements(p_events) e
        WHERE e->>'questionRevisionId' ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$' ORDER BY 1
    LOOP
        PERFORM pg_advisory_xact_lock_shared(42, hashtext(revision));
    END LOOP;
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
                    'schedulerConfigId','contentVersion','outcome','rating','hintLevel','responseTimeMs','mode','questionRevisionId','confusedWithUnitId'] = '{}'::jsonb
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
                AND (NOT item ? 'responseTimeMs' OR item @? 'strict $.responseTimeMs ? (@.type() == "number" && @ == @.floor() && @ >= 0 && @ <= 2147483647)')
                AND (NOT item ? 'mode' OR item->>'mode' IN ('recall', 'recognition', 'passive'))
                AND (NOT item ? 'questionRevisionId' OR (jsonb_typeof(item->'questionRevisionId') = 'string'
                    AND item->>'questionRevisionId' ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$'))
                AND (NOT item ? 'confusedWithUnitId' OR (jsonb_typeof(item->'confusedWithUnitId') = 'string'
                    AND length(item->>'confusedWithUnitId') BETWEEN 1 AND 128 AND item->>'confusedWithUnitId' <> item->>'memoryUnitId'
                    AND EXISTS (SELECT 1 FROM public.release_memory_unit m WHERE m.unit_id = item->>'confusedWithUnitId'
                                AND to_jsonb(m.version) = item->'contentVersion')))
                AND (NOT item ? 'mode' OR lower(item->>'schedulerConfigId') = '00000000-0000-4000-8000-000000000006'
                    OR EXISTS (SELECT 1 FROM public.scheduler_config s WHERE s.owner_id = caller
                               AND s.id::text = lower(item->>'schedulerConfigId'))),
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
                        payload := payload || jsonb_build_object('clockSkew', 'future', 'effectiveAtMs',
                            floor(extract(epoch FROM transaction_timestamp()) * 1000)::bigint);
                    END IF;
                    INSERT INTO public.review_journal (owner_id, position, change) VALUES (caller, next_position, payload);
                    next_position := next_position + 1;
                    IF EXISTS (SELECT 1 FROM htn_private.invalid_question_revision
                               WHERE revision_id = item->>'questionRevisionId')
                       AND htn_private.append_review_invalidation(caller, event_id, 'content_error') THEN
                        next_position := next_position + 1;
                    END IF;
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
