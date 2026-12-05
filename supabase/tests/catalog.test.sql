BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT plan(5);

SELECT is(
    (SELECT unit_id FROM release_memory_unit WHERE version = 1),
    'fixture-unit',
    'The local reset loads the synthetic release and memory unit'
);

SELECT ok(NOT EXISTS (
    SELECT 1 FROM pg_class
    WHERE relnamespace = 'public'::regnamespace
      AND relkind = 'r' AND NOT relrowsecurity
), 'Product catalog tables have RLS enabled');

SELECT ok(NOT EXISTS (
    SELECT 1 FROM pg_tables
    WHERE schemaname = 'public'
      AND has_table_privilege('anon', format('%I.%I', schemaname, tablename), 'SELECT')
), 'Anonymous callers cannot read unreleased catalog tables');

SELECT ok(NOT EXISTS (
    SELECT 1 FROM pg_tables
    WHERE schemaname = 'public'
      AND has_table_privilege('authenticated', format('%I.%I', schemaname, tablename), 'INSERT, UPDATE, DELETE')
), 'Authenticated callers cannot write the catalog');

SELECT throws_ok(
    $$INSERT INTO release_memory_unit VALUES (1, 'missing-unit', 'fixture-sense')$$,
    '23503',
    NULL,
    'A release cannot reference an unknown memory unit'
);

SELECT * FROM finish();
ROLLBACK;
