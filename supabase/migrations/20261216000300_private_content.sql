-- Personal use. Keep all existing accounts, invitations and learning records intact.
CREATE OR REPLACE FUNCTION htn_private.registration_state() RETURNS text
LANGUAGE sql STABLE SET search_path = '' AS $$ SELECT 'closed'::text $$;
REVOKE EXECUTE ON FUNCTION public.htn_registration_claim() FROM PUBLIC, anon, authenticated;

-- Only the explicitly designated account may read. Never infer identity from admin or legacy learner access.
ALTER TABLE htn_private.account_access ADD COLUMN is_owner boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX single_content_owner ON htn_private.account_access (is_owner) WHERE is_owner;

CREATE FUNCTION public.htn_content_owner() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT EXISTS (
        SELECT 1 FROM htn_private.account_access
        WHERE user_id = auth.uid() AND is_owner AND public.htn_account_access() IN ('owner','admin')
    )
$$;
REVOKE EXECUTE ON FUNCTION public.htn_content_owner() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.htn_content_owner() TO authenticated;

-- Keep the existing pack and blob logic private. Only the checked readers are exposed.
ALTER FUNCTION public.htn_content_pack(integer) SET SCHEMA htn_private;
ALTER FUNCTION public.htn_content_v2_read(integer,text,text) SET SCHEMA htn_private;
REVOKE EXECUTE ON FUNCTION htn_private.htn_content_pack(integer),
    htn_private.htn_content_v2_read(integer,text,text) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.htn_content_pack(p_version integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF NOT public.htn_content_owner() THEN
        RAISE insufficient_privilege;
    END IF;
    RETURN htn_private.htn_content_pack(p_version);
END;
$$;

CREATE OR REPLACE FUNCTION public.htn_content_pack() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT public.htn_content_pack((SELECT active FROM htn_private.content_state))
$$;

CREATE FUNCTION public.htn_content_v2_read(p_version integer DEFAULT NULL, p_kind text DEFAULT NULL, p_id text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF NOT public.htn_content_owner() THEN
        RAISE insufficient_privilege;
    END IF;
    RETURN htn_private.htn_content_v2_read(p_version, p_kind, p_id);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.htn_content_pack(), public.htn_content_pack(integer),
    public.htn_content_v2_read(integer,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.htn_content_pack(), public.htn_content_pack(integer),
    public.htn_content_v2_read(integer,text,text) TO authenticated;
