CREATE TABLE htn_private.data_rights_fixture (
    user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE
);
CREATE TABLE htn_private.account_tombstone (
    user_id uuid PRIMARY KEY,
    requested_at timestamptz NOT NULL,
    purge_after timestamptz NOT NULL,
    purged_at timestamptz,
    CHECK (purge_after >= requested_at AND (purged_at IS NULL OR purged_at >= purge_after))
);
ALTER TABLE htn_private.data_rights_fixture ENABLE ROW LEVEL SECURITY;
ALTER TABLE htn_private.account_tombstone ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION htn_private.block_deleted_account() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM htn_private.account_tombstone WHERE user_id = NEW.user_id) THEN
        RAISE integrity_constraint_violation USING MESSAGE = 'Account deletion recorded';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER block_deleted_account
    BEFORE INSERT OR UPDATE OF user_id ON htn_private.account_access
    FOR EACH ROW EXECUTE FUNCTION htn_private.block_deleted_account();

CREATE FUNCTION htn_private.block_deleted_identity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM htn_private.account_tombstone WHERE user_id = NEW.id) THEN
        RAISE integrity_constraint_violation USING MESSAGE = 'Account deletion recorded';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER htn_block_deleted_identity
    BEFORE INSERT OR UPDATE OF id ON auth.users
    FOR EACH ROW EXECUTE FUNCTION htn_private.block_deleted_identity();

CREATE OR REPLACE FUNCTION public.htn_account_access() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT CASE WHEN NOT account.is_admin THEN 'owner'
                WHEN auth.jwt()->>'aal' = 'aal2' THEN 'admin'
                ELSE 'needs_mfa' END
    FROM htn_private.account_access account
    WHERE account.user_id = htn_private.session_owner() AND account.locked_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM htn_private.account_tombstone gone WHERE gone.user_id = account.user_id)
$$;

CREATE FUNCTION public.htn_data_export() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    caller uuid := auth.uid();
BEGIN
    IF public.htn_account_access() NOT IN ('owner','admin') OR public.htn_account_access() IS NULL THEN
        RAISE insufficient_privilege;
    END IF;
    RETURN jsonb_build_object(
        'account', (SELECT jsonb_build_object('id', id, 'email', email, 'createdAt', created_at) FROM auth.users WHERE id = caller),
        'devices', (SELECT coalesce(jsonb_agg(device.id ORDER BY device.id), '[]'::jsonb)
            FROM public.sync_device device WHERE owner_id = caller),
        'reviewJournal', (SELECT coalesce(jsonb_agg(journal.change ORDER BY position), '[]'::jsonb)
            FROM public.review_journal journal WHERE owner_id = caller),
        'notebook', (SELECT coalesce(jsonb_agg(note.payload ORDER BY sequence), '[]'::jsonb)
            FROM htn_private.notebook_operation note WHERE owner_id = caller),
        'feedback', (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'message', message, 'item', item_id,
            'version', item_version, 'replyEmail', reply_email, 'at', created_at) ORDER BY created_at, id), '[]'::jsonb)
            FROM htn_private.community_feedback WHERE owner_id = caller)
    );
END;
$$;

CREATE FUNCTION public.htn_deletion_status() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT jsonb_build_object(
        'eligible', coalesce(public.htn_account_access() IN ('owner','admin'), false) AND
            EXISTS (SELECT 1 FROM htn_private.data_rights_fixture WHERE user_id = auth.uid()),
        'requested', EXISTS (SELECT 1 FROM htn_private.account_tombstone gone
            JOIN htn_private.auth_config config ON auth.jwt()->>'iss' = config.issuer WHERE gone.user_id = auth.uid())
    )
$$;

CREATE FUNCTION public.htn_delete_account(p_password_session uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    caller uuid := auth.uid();
    requested timestamptz := clock_timestamp();
BEGIN
    IF htn_private.session_owner() IS NULL THEN RAISE insufficient_privilege; END IF;
    -- Serialize repeat requests while retaining the original request timestamp.
    PERFORM 1 FROM htn_private.account_access WHERE user_id = caller FOR UPDATE;
    IF EXISTS (SELECT 1 FROM htn_private.account_tombstone WHERE user_id = caller) THEN RETURN 'requested'; END IF;
    IF NOT coalesce(public.htn_account_access() IN ('owner','admin'), false) OR
       NOT EXISTS (SELECT 1 FROM htn_private.data_rights_fixture WHERE user_id = caller)
    THEN RAISE insufficient_privilege; END IF;
    IF NOT EXISTS (
        SELECT 1 FROM auth.sessions session JOIN auth.mfa_amr_claims method ON session.id = method.session_id
        WHERE session.id = p_password_session AND session.user_id = caller AND session.id::text <> auth.jwt()->>'session_id'
          AND method.authentication_method = 'password' AND method.created_at BETWEEN requested - interval '2 minutes' AND requested
          AND session.created_at BETWEEN requested - interval '2 minutes' AND requested
    ) THEN RETURN 'reauth_required'; END IF;
    INSERT INTO htn_private.account_tombstone (user_id, requested_at, purge_after)
        VALUES (caller, requested, requested + interval '7 days');
    UPDATE htn_private.account_access SET locked_at = requested WHERE user_id = caller;
    DELETE FROM auth.sessions WHERE user_id = caller;
    RETURN 'requested';
END;
$$;

-- Invoked by the local operator/test only. D17 and D26 keep the live policy and backup retention pending.
CREATE FUNCTION htn_private.apply_retention(p_now timestamptz DEFAULT now()) RETURNS jsonb
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
    due uuid;
    erased integer := 0;
    feedback integer;
    audit integer;
BEGIN
    IF p_now IS NULL THEN RAISE invalid_parameter_value; END IF;
    FOR due IN SELECT user_id FROM htn_private.account_tombstone
        WHERE purged_at IS NULL AND purge_after <= p_now FOR UPDATE
    LOOP
        UPDATE htn_private.content_draft SET approved_by = NULL WHERE approved_by = due;
        DELETE FROM auth.users WHERE id = due;
        UPDATE htn_private.account_tombstone SET purged_at = p_now WHERE user_id = due;
        erased := erased + 1;
    END LOOP;
    DELETE FROM htn_private.community_feedback WHERE created_at <= p_now - interval '90 days';
    GET DIAGNOSTICS feedback = ROW_COUNT;
    DELETE FROM htn_private.ops_audit WHERE created_at <= p_now - interval '30 days';
    GET DIAGNOSTICS audit = ROW_COUNT;
    RETURN jsonb_build_object('accounts', erased, 'feedback', feedback, 'audit', audit);
END;
$$;

REVOKE ALL ON FUNCTION htn_private.block_deleted_account(), htn_private.block_deleted_identity(), htn_private.apply_retention(timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.htn_data_export(), public.htn_deletion_status(),
    public.htn_delete_account(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.htn_data_export(), public.htn_deletion_status(),
    public.htn_delete_account(uuid) TO authenticated;
