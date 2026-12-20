#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."

source scripts/staging.local.sh
[[ "$staging_ref" =~ ^[a-z0-9]{20}$ && "$CLOUDFLARE_ACCOUNT_ID" =~ ^[a-f0-9]{32}$ &&
   "$VITE_API_ORIGIN" =~ ^https://[a-z0-9-]+[.][a-z0-9-]+[.]workers[.]dev$ ]] || exit 1
export CLOUDFLARE_ACCOUNT_ID VITE_API_ORIGIN
staging_issuer="https://${staging_ref}.supabase.co/auth/v1"
if [[ "${HTN_STAGING_AUTH_ISSUER:-}" != "$staging_issuer" ]]; then
    echo "Confirm the canonical Auth issuer for the fixed staging project in HTN_STAGING_AUTH_ISSUER before deploying." >&2
    exit 1
fi
supabase=(pnpm exec supabase --profile "$PWD/supabase/staging-profile.yaml")
export WRANGLER_SEND_METRICS=false

if ! projects=$("${supabase[@]}" projects list -o json) || ! node -e '
    const target = process.argv[1];
    const projects = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
    process.exit(projects.some(project => project.id === target) ? 0 : 1);
' "$staging_ref" <<<"$projects"; then
    echo "Supabase CLI profile htn-staging cannot access the fixed staging project." >&2
    exit 1
fi

pnpm --filter @htn/web build
sed "s|connect-src 'self'|connect-src 'self' $VITE_API_ORIGIN|" apps/web/public/_headers > apps/web/dist/_headers
"${supabase[@]}" db push --remote="$staging_ref" --dry-run
"${supabase[@]}" db push --remote="$staging_ref" --skip-vault --yes
"${supabase[@]}" db query --remote="$staging_ref" --yes "
DO \$\$
BEGIN
    INSERT INTO htn_private.auth_config (issuer) VALUES ('$staging_issuer')
    ON CONFLICT (singleton) DO NOTHING;
    IF NOT EXISTS (SELECT FROM htn_private.auth_config WHERE singleton AND issuer = '$staging_issuer') THEN
        RAISE EXCEPTION 'Configured Auth issuer does not match the fixed staging project';
    END IF;
END;
\$\$;"
pnpm --filter @htn/api exec wrangler deploy --env staging --env-file /dev/null \
    --var "SUPABASE_URL:https://$staging_ref.supabase.co" --var "API_ORIGIN:$VITE_API_ORIGIN"
pnpm --filter @htn/api exec wrangler pages deploy dist --cwd ../web \
    --project-name htn-web-staging --branch main --env-file /dev/null
