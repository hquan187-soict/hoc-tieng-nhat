-- Apply the active-account check to both read signatures before looking up a cursor.
CREATE OR REPLACE FUNCTION public.htn_sync_read(p_cursor uuid, p_snapshot boolean, p_retained boolean) RETURNS jsonb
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
    IF public.htn_account_access() IS NULL THEN
        RAISE EXCEPTION 'Account inaccessible' USING ERRCODE = '42501';
    END IF;
    SELECT COALESCE(max(position), 0) INTO tail_position FROM public.review_journal WHERE owner_id = caller;
    IF p_cursor IS NOT NULL THEN
        SELECT position, recorded_at INTO after_position, recorded FROM public.review_journal
        WHERE owner_id = caller AND cursor = p_cursor;
        IF NOT FOUND THEN RETURN '{"code":"INVALID_CURSOR"}'::jsonb; END IF;
        -- A complete snapshot can always resume at its tail, regardless of age.
        IF p_retained IS NOT TRUE AND after_position < tail_position AND recorded < pg_catalog.transaction_timestamp() - interval '30 days' THEN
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
