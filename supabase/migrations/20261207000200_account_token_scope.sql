CREATE TABLE htn_private.auth_config (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    issuer text NOT NULL CHECK (btrim(issuer) <> '')
);
ALTER TABLE htn_private.auth_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON htn_private.auth_config FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.htn_account_access() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
    SELECT CASE WHEN NOT account.is_admin THEN 'owner'
                WHEN auth.jwt()->>'aal' = 'aal2' THEN 'admin'
                ELSE 'needs_mfa' END
    FROM htn_private.account_access account
    JOIN auth.sessions session ON session.user_id = account.user_id
       AND session.id = CASE WHEN pg_catalog.pg_input_is_valid(auth.jwt()->>'session_id', 'uuid')
                             THEN (auth.jwt()->>'session_id')::uuid END
    JOIN htn_private.auth_config config
      ON jsonb_typeof(auth.jwt()->'iss') = 'string'
     AND auth.jwt()->>'iss' = config.issuer
    WHERE account.user_id = auth.uid()
      AND CASE jsonb_typeof(auth.jwt()->'aud')
          WHEN 'string' THEN auth.jwt()->>'aud' = 'authenticated'
          WHEN 'array' THEN (auth.jwt()->'aud') @> '["authenticated"]'::jsonb
               AND NOT jsonb_path_exists(auth.jwt()->'aud', 'strict $[*] ? (@.type() != "string")')
          ELSE false
      END;
$$;
