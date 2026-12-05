BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT plan(8);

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

SELECT is(
    (SELECT count(DISTINCT item.kind) FROM public.release_knowledge_item r
     JOIN public.knowledge_item item ON item.id = r.item_id
     JOIN public.source s ON s.id = r.source_id WHERE r.version = 1 AND s.license_code = 'FIXTURE'),
    3::bigint, 'Vocabulary, Kanji and grammar all have release provenance');
SELECT is(
    (SELECT to_item_id FROM public.knowledge_relation WHERE version = 1 AND from_item_id = 'fixture-kanji'),
    'fixture-item', 'Catalog relation points at the shared item ID');
SELECT is(
    (SELECT array_agg(r.revision_id ORDER BY m.version)
     FROM public.release_memory_unit m JOIN public.release_sense_version r USING (version, sense_id)
     WHERE m.unit_id = 'fixture-unit'),
    ARRAY['fixture-revision', 'fixture-revision-v2'], 'The stable memory unit resolves to the original wording by version');

SELECT * FROM finish();
ROLLBACK;
