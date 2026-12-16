-- Synthetic notebook round trip only. No external dump, Auth export or persistent target.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT plan(7);

INSERT INTO auth.users(id) VALUES ('15000000-0000-4000-8000-000000000001'), ('15000000-0000-4000-8000-000000000002');
INSERT INTO htn_private.account_access(user_id, is_owner, is_admin) VALUES
    ('15000000-0000-4000-8000-000000000001', true, false),
    ('15000000-0000-4000-8000-000000000002', false, true);
INSERT INTO htn_private.notebook_operation VALUES
    ('15000000-0000-4000-8000-000000000001',1,gen_random_uuid(),'{"body":"仮名"}'),
    ('15000000-0000-4000-8000-000000000001',2,gen_random_uuid(),'{"body":"ghi chú giả"}'),
    ('15000000-0000-4000-8000-000000000002',1,gen_random_uuid(),'{"body":"separate admin"}');

CREATE TEMP TABLE snapshot_fixture AS
SELECT jsonb_agg(to_jsonb(n) ORDER BY sequence) AS rows_json, max(sequence) AS watermark
FROM htn_private.notebook_operation n JOIN htn_private.account_access a ON a.user_id = n.owner_id
WHERE a.is_owner AND n.owner_id = '15000000-0000-4000-8000-000000000001';
CREATE TEMP TABLE restored_fixture (LIKE htn_private.notebook_operation INCLUDING ALL);
INSERT INTO restored_fixture
SELECT r.* FROM snapshot_fixture s, jsonb_populate_recordset(NULL::htn_private.notebook_operation, s.rows_json) r;

SELECT is((SELECT count(*) FROM restored_fixture),2::bigint,'Both owner operations restored');
SELECT is((SELECT max(sequence) FROM restored_fixture),(SELECT watermark FROM snapshot_fixture),'Cursor preserved');
SELECT is((SELECT max(sequence) FROM restored_fixture),2::bigint,'Latest synthetic commit present');
SELECT is((SELECT count(*) FROM restored_fixture WHERE owner_id='15000000-0000-4000-8000-000000000002'),0::bigint,
    'Separate admin excluded');
SELECT is((SELECT jsonb_agg(to_jsonb(r) ORDER BY sequence) FROM restored_fixture r),
    (SELECT jsonb_agg(to_jsonb(n) ORDER BY sequence) FROM htn_private.notebook_operation n
        WHERE owner_id='15000000-0000-4000-8000-000000000001'),'IDs, order and Unicode payloads match source');
SELECT is((SELECT count(*) FROM htn_private.notebook_operation WHERE owner_id='15000000-0000-4000-8000-000000000002'),
    1::bigint,'Other account unchanged');
SELECT is((SELECT count(*) FROM htn_private.account_access WHERE is_owner),1::bigint,'Owner mapping unchanged');
SELECT * FROM finish();
ROLLBACK;
