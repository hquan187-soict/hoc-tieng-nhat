CREATE SCHEMA htn_private;
REVOKE ALL ON SCHEMA htn_private FROM PUBLIC, anon, authenticated;

CREATE TABLE htn_private.account_access (
    user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    is_admin boolean NOT NULL DEFAULT false
);
ALTER TABLE htn_private.account_access ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.htn_account_access() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
    SELECT CASE WHEN NOT account.is_admin THEN 'owner'
                WHEN auth.jwt()->>'aal' = 'aal2' THEN 'admin'
                ELSE 'needs_mfa' END
    FROM htn_private.account_access account
    JOIN auth.sessions session ON session.user_id = account.user_id
       AND session.id = CASE WHEN pg_catalog.pg_input_is_valid(auth.jwt()->>'session_id', 'uuid')
                             THEN (auth.jwt()->>'session_id')::uuid END
    WHERE account.user_id = auth.uid();
$$;
REVOKE ALL ON FUNCTION public.htn_account_access() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.htn_account_access() TO authenticated;

CREATE POLICY allowed_account_devices ON public.sync_device AS RESTRICTIVE FOR SELECT TO authenticated
USING ((SELECT public.htn_account_access()) IS NOT NULL);
CREATE POLICY allowed_account_events ON public.review_event AS RESTRICTIVE FOR SELECT TO authenticated
USING ((SELECT public.htn_account_access()) IS NOT NULL);
CREATE POLICY allowed_account_journal ON public.review_journal AS RESTRICTIVE FOR SELECT TO authenticated
USING ((SELECT public.htn_account_access()) IS NOT NULL);

ALTER FUNCTION public.htn_sync_push(uuid, uuid, jsonb) SET SCHEMA htn_private;
REVOKE ALL ON FUNCTION htn_private.htn_sync_push(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.htn_sync_push(p_device_id uuid, p_batch_id uuid, p_events jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
    IF public.htn_account_access() IS NULL THEN
        RAISE EXCEPTION 'Account inaccessible' USING ERRCODE = '42501';
    END IF;
    RETURN htn_private.htn_sync_push(p_device_id, p_batch_id, p_events);
END;
$$;
REVOKE ALL ON FUNCTION public.htn_sync_push(uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.htn_sync_push(uuid, uuid, jsonb) TO authenticated;

CREATE FUNCTION public.htn_admin_check() RETURNS boolean
LANGUAGE sql STABLE SET search_path = ''
AS $$ SELECT COALESCE(public.htn_account_access() = 'admin', false) $$;
REVOKE ALL ON FUNCTION public.htn_admin_check() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.htn_admin_check() TO authenticated;
