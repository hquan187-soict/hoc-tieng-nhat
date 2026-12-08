ALTER TABLE htn_private.account_access ADD COLUMN locked_at timestamptz;

CREATE FUNCTION htn_private.session_owner() RETURNS uuid
LANGUAGE sql STABLE SET search_path = '' AS $$
    SELECT session.user_id
    FROM auth.sessions session
    JOIN htn_private.auth_config config ON auth.jwt()->>'iss' = config.issuer
    WHERE session.user_id = auth.uid()
      AND session.id = CASE WHEN pg_catalog.pg_input_is_valid(auth.jwt()->>'session_id', 'uuid')
                            THEN (auth.jwt()->>'session_id')::uuid END
      AND CASE jsonb_typeof(auth.jwt()->'aud')
          WHEN 'string' THEN auth.jwt()->>'aud' = 'authenticated'
          WHEN 'array' THEN (auth.jwt()->'aud') @> '["authenticated"]'::jsonb
               AND NOT jsonb_path_exists(auth.jwt()->'aud', 'strict $[*] ? (@.type() != "string")')
          ELSE false
      END
$$;

CREATE OR REPLACE FUNCTION public.htn_account_access() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT CASE WHEN NOT account.is_admin THEN 'owner'
                WHEN auth.jwt()->>'aal' = 'aal2' THEN 'admin'
                ELSE 'needs_mfa' END
    FROM htn_private.account_access account
    WHERE account.user_id = htn_private.session_owner() AND account.locked_at IS NULL
$$;

CREATE TABLE htn_private.ops_config (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    registration_enabled boolean NOT NULL DEFAULT false,
    signup_cap integer NOT NULL DEFAULT 15 CHECK (signup_cap BETWEEN 1 AND 100),
    fixture_enabled boolean NOT NULL DEFAULT false,
    service_status text NOT NULL DEFAULT 'operational' CHECK (service_status IN ('operational','maintenance','disrupted'))
);
INSERT INTO htn_private.ops_config DEFAULT VALUES;

CREATE TABLE htn_private.quota_meter (
    metric text PRIMARY KEY,
    used bigint CHECK (used >= 0),
    ceiling bigint CHECK (ceiling > 0),
    measured_at timestamptz,
    CHECK ((used IS NULL AND ceiling IS NULL AND measured_at IS NULL) OR
           (used IS NOT NULL AND ceiling IS NOT NULL AND measured_at IS NOT NULL))
);
INSERT INTO htn_private.quota_meter (metric) VALUES
    ('worker_requests'), ('worker_cpu'), ('supabase_database'), ('supabase_storage'), ('supabase_egress'), ('supabase_active_users');

CREATE TABLE htn_private.signup_invite (
    user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
);

CREATE TABLE htn_private.community_feedback (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    kind text NOT NULL CHECK (kind IN ('contact','feedback','content')),
    owner_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
    item_id text,
    item_version integer REFERENCES public.content_release(version),
    reply_email text,
    message text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX community_feedback_created_at ON htn_private.community_feedback (created_at);

CREATE TABLE htn_private.ops_audit (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    actor uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    target uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    action text NOT NULL CHECK (action IN ('lock','unlock','settings')),
    created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE htn_private.ops_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE htn_private.quota_meter ENABLE ROW LEVEL SECURITY;
ALTER TABLE htn_private.signup_invite ENABLE ROW LEVEL SECURITY;
ALTER TABLE htn_private.community_feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE htn_private.ops_audit ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION htn_private.registration_state() RETURNS text
LANGUAGE sql STABLE SET search_path = '' AS $$
    SELECT CASE
        WHEN NOT fixture_enabled OR NOT registration_enabled OR service_status <> 'operational' THEN 'closed'
        WHEN EXISTS (SELECT 1 FROM htn_private.quota_meter
                     WHERE measured_at IS NULL OR measured_at <= now() - interval '24 hours' OR measured_at > now()) THEN 'unavailable'
        WHEN EXISTS (SELECT 1 FROM htn_private.quota_meter WHERE used::numeric * 100 >= ceiling::numeric * 95) THEN 'quota'
        WHEN (SELECT count(*) FROM htn_private.account_access WHERE NOT is_admin) >= signup_cap THEN 'capacity'
        ELSE 'open' END
    FROM htn_private.ops_config
$$;

CREATE FUNCTION public.htn_public_status() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT jsonb_build_object('service', service_status, 'registration', htn_private.registration_state())
    FROM htn_private.ops_config
$$;

CREATE FUNCTION public.htn_registration_claim() RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    caller uuid := htn_private.session_owner();
    gate text;
BEGIN
    IF caller IS NULL THEN RAISE insufficient_privilege; END IF;
    -- Serialize invite claims with settings and quota samples before counting accounts.
    PERFORM 1 FROM htn_private.ops_config FOR UPDATE;
    IF public.htn_account_access() IS NOT NULL THEN RETURN 'active'; END IF;
    gate := htn_private.registration_state();
    IF gate <> 'open' THEN RETURN gate; END IF;
    DELETE FROM htn_private.signup_invite WHERE user_id = caller AND expires_at > now();
    IF NOT FOUND THEN RETURN 'invite_required'; END IF;
    INSERT INTO htn_private.account_access (user_id) VALUES (caller);
    RETURN 'active';
END;
$$;

CREATE FUNCTION public.htn_community_submit(p_kind text, p_message text, p_email text, p_item text, p_version integer)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    caller uuid;
BEGIN
    IF p_kind IS NULL OR p_kind NOT IN ('contact','feedback','content') OR
       p_message IS NULL OR char_length(btrim(p_message)) NOT BETWEEN 1 AND 1000 OR
       (p_email IS NOT NULL AND (char_length(p_email) > 254 OR p_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$')) OR
       (p_kind <> 'content' AND (p_item IS NOT NULL OR p_version IS NOT NULL))
    THEN RAISE invalid_parameter_value; END IF;
    IF auth.uid() IS NOT NULL THEN
        IF public.htn_account_access() IS NULL THEN RAISE insufficient_privilege; END IF;
        caller := auth.uid();
    END IF;
    IF p_kind = 'content' THEN
        IF caller IS NULL THEN RAISE insufficient_privilege; END IF;
        IF p_email IS NOT NULL OR NOT EXISTS (
            SELECT 1 FROM public.release_knowledge_item item
            JOIN htn_private.content_state state ON state.active = item.version
            WHERE item.item_id = p_item AND item.version = p_version
        ) THEN RAISE invalid_parameter_value; END IF;
    END IF;
    -- PostgREST may also invoke this function without the Worker rate limiter.
    PERFORM pg_advisory_xact_lock(1300, 1);
    IF (SELECT count(*) FROM htn_private.community_feedback WHERE created_at > now() - interval '1 hour') >= 30
    THEN RETURN 'limited'; END IF;
    INSERT INTO htn_private.community_feedback (kind, owner_id, item_id, item_version, reply_email, message)
        VALUES (p_kind, caller, p_item, p_version, p_email, btrim(p_message));
    RETURN 'received';
END;
$$;

CREATE FUNCTION public.htn_ops_overview(p_query text DEFAULT '') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF NOT public.htn_admin_check() THEN RAISE insufficient_privilege; END IF;
    IF p_query IS NULL OR char_length(p_query) > 254 THEN RAISE invalid_parameter_value; END IF;
    RETURN jsonb_build_object(
        'status', public.htn_public_status(),
        'fixture', (SELECT fixture_enabled FROM htn_private.ops_config),
        'enabled', (SELECT registration_enabled FROM htn_private.ops_config),
        'cap', (SELECT signup_cap FROM htn_private.ops_config),
        'learners', (SELECT count(*) FROM htn_private.account_access WHERE NOT is_admin),
        'meters', (SELECT jsonb_agg(jsonb_build_object('metric', metric, 'used', used, 'limit', ceiling,
            'measuredAt', measured_at, 'threshold', CASE
                WHEN measured_at IS NULL OR measured_at <= now() - interval '24 hours' OR measured_at > now() THEN NULL
                WHEN used::numeric * 100 >= ceiling::numeric * 95 THEN 95
                WHEN used::numeric * 100 >= ceiling::numeric * 85 THEN 85
                WHEN used::numeric * 100 >= ceiling::numeric * 70 THEN 70
                WHEN used::numeric * 100 >= ceiling::numeric * 50 THEN 50 ELSE 0 END) ORDER BY metric)
            FROM htn_private.quota_meter),
        'users', (SELECT coalesce(jsonb_agg(to_jsonb(match) ORDER BY match.email, match.id), '[]'::jsonb) FROM (
            SELECT account.user_id AS id, person.email, account.locked_at IS NOT NULL AS locked
            FROM htn_private.account_access account JOIN auth.users person ON person.id = account.user_id
            WHERE NOT account.is_admin AND length(btrim(p_query)) >= 2
              AND strpos(lower(person.email), lower(btrim(p_query))) > 0
            ORDER BY person.email, account.user_id LIMIT 20
        ) match),
        'feedback', (SELECT coalesce(jsonb_agg(to_jsonb(item) ORDER BY item.created_at DESC, item.id), '[]'::jsonb) FROM (
            SELECT id, kind, item_id, item_version, reply_email, message, created_at
            FROM htn_private.community_feedback ORDER BY created_at DESC, id LIMIT 30
        ) item)
    );
END;
$$;

CREATE FUNCTION public.htn_ops_lock(p_user uuid, p_locked boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF NOT public.htn_admin_check() THEN RAISE insufficient_privilege; END IF;
    IF p_locked IS NULL THEN RAISE invalid_parameter_value; END IF;
    UPDATE htn_private.account_access SET locked_at = CASE WHEN p_locked THEN now() END
        WHERE user_id = p_user AND NOT is_admin AND (locked_at IS NOT NULL) <> p_locked;
    IF FOUND THEN
        IF p_locked THEN DELETE FROM auth.sessions WHERE user_id = p_user; END IF;
        INSERT INTO htn_private.ops_audit (actor, target, action)
            VALUES (auth.uid(), p_user, CASE WHEN p_locked THEN 'lock' ELSE 'unlock' END);
        RETURN true;
    END IF;
    RETURN EXISTS (SELECT 1 FROM htn_private.account_access WHERE user_id = p_user AND NOT is_admin);
END;
$$;

CREATE FUNCTION public.htn_ops_settings(p_enabled boolean, p_cap integer, p_service text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF NOT public.htn_admin_check() THEN RAISE insufficient_privilege; END IF;
    IF p_enabled IS NULL OR p_cap IS NULL OR p_cap NOT BETWEEN 1 AND 100 OR
       p_service IS NULL OR p_service NOT IN ('operational','maintenance','disrupted')
    THEN RAISE invalid_parameter_value; END IF;
    UPDATE htn_private.ops_config SET registration_enabled = p_enabled, signup_cap = p_cap, service_status = p_service
        WHERE fixture_enabled;
    IF NOT FOUND THEN RETURN false; END IF;
    INSERT INTO htn_private.ops_audit (actor, action) VALUES (auth.uid(), 'settings');
    RETURN true;
END;
$$;

-- The meter writer is a local operator/fixture role. No client supplies its own readings.
CREATE FUNCTION htn_private.record_quota(p_metric text, p_used bigint, p_ceiling bigint, p_at timestamptz) RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    PERFORM 1 FROM htn_private.ops_config WHERE fixture_enabled FOR UPDATE;
    IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
    UPDATE htn_private.quota_meter SET used = p_used, ceiling = p_ceiling, measured_at = p_at WHERE metric = p_metric;
    IF NOT FOUND THEN RAISE invalid_parameter_value; END IF;
END;
$$;

REVOKE ALL ON FUNCTION htn_private.session_owner(),
    htn_private.registration_state(), htn_private.record_quota(text, bigint, bigint, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.htn_public_status(), public.htn_registration_claim(),
    public.htn_community_submit(text, text, text, text, integer), public.htn_ops_overview(text),
    public.htn_ops_lock(uuid, boolean), public.htn_ops_settings(boolean, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.htn_public_status(), public.htn_community_submit(text, text, text, text, integer) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.htn_registration_claim(), public.htn_ops_overview(text),
    public.htn_ops_lock(uuid, boolean), public.htn_ops_settings(boolean, integer, text) TO authenticated;
