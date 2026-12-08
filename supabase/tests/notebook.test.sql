BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT plan(7);

INSERT INTO auth.users (id) VALUES
    ('d1200000-0000-4000-8000-000000000001'), ('d1200000-0000-4000-8000-000000000002');
INSERT INTO htn_private.account_access (user_id) VALUES
    ('d1200000-0000-4000-8000-000000000001'), ('d1200000-0000-4000-8000-000000000002');
INSERT INTO auth.sessions (id, user_id) VALUES
    ('d1200000-0000-4000-8100-000000000001', 'd1200000-0000-4000-8000-000000000001'),
    ('d1200000-0000-4000-8100-000000000002', 'd1200000-0000-4000-8000-000000000002');

SELECT ok(NOT has_function_privilege('anon', 'public.htn_notebook_exchange(bigint,jsonb)', 'EXECUTE'), 'Guest cannot exchange');
SELECT ok(NOT has_table_privilege('authenticated', 'htn_private.notebook_operation', 'SELECT,INSERT,UPDATE,DELETE'),
    'Operations are kept behind the owner-scoped RPC');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"iss":"http://127.0.0.1:54321/auth/v1","aud":"authenticated","sub":"d1200000-0000-4000-8000-000000000001","session_id":"d1200000-0000-4000-8100-000000000001","role":"authenticated","aal":"aal1"}';
SELECT is(public.htn_notebook_exchange(0,
    '[{"kind":"folder","id":"d1200000-0000-4000-8200-000000000001","name":"A","parent":null,"at":1}]') ->> 'cursor',
    '1', 'Stored operation acknowledged to owner A');
SELECT is(public.htn_notebook_exchange(0,
    '[{"kind":"folder","id":"d1200000-0000-4000-8200-000000000001","name":"A","parent":null,"at":1}]') ->> 'cursor',
    '1', 'Retry is idempotent');
SELECT throws_ok($$SELECT public.htn_notebook_exchange(1,
    '[{"kind":"folder","id":"d1200000-0000-4000-8200-000000000001","name":"changed","parent":null,"at":1}]')$$,
    '23505', 'unique_violation', 'Operation ID cannot overwrite its prior body');
SET LOCAL request.jwt.claims = '{"iss":"http://127.0.0.1:54321/auth/v1","aud":"authenticated","sub":"d1200000-0000-4000-8000-000000000002","session_id":"d1200000-0000-4000-8100-000000000002","role":"authenticated","aal":"aal1"}';
SELECT is(public.htn_notebook_exchange(0, '[]') -> 'operations', '[]'::jsonb, 'B reads no operations from A');
SELECT is(public.htn_notebook_exchange(0,
    '[{"kind":"folder","id":"d1200000-0000-4000-8200-000000000001","name":"B","parent":null,"at":1}]') -> 'operations' -> 0 ->> 'name',
    'B', 'Same operation UUID in B is isolated from A');
SELECT * FROM finish();
ROLLBACK;
