-- Only login and factor management need to distinguish pending MFA from denial.
CREATE FUNCTION public.htn_login_access() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT CASE WHEN NOT account.is_admin THEN 'owner'
                WHEN auth.jwt()->>'aal' = 'aal2' THEN 'admin'
                ELSE 'needs_mfa' END
    FROM htn_private.account_access account
    WHERE account.user_id = htn_private.session_owner() AND account.locked_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM htn_private.account_tombstone gone WHERE gone.user_id = account.user_id)
$$;

REVOKE ALL ON FUNCTION public.htn_login_access() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.htn_login_access() TO authenticated;

-- Keep the original function identity so existing RLS policies also fail closed.
CREATE OR REPLACE FUNCTION public.htn_account_access() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT nullif(public.htn_login_access(), 'needs_mfa')
$$;
