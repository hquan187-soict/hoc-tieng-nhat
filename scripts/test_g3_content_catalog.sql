-- Run after loading the synthetic v1 catalog and the candidate migration.
\set ON_ERROR_STOP on

DO $$
BEGIN
    IF (SELECT count(*) FROM release_sense_version WHERE version = 1) <> 5 OR
       EXISTS (
           SELECT sense_id, revision_id, status FROM release_sense
           EXCEPT
           SELECT sense_id, revision_id, status FROM release_sense_version WHERE version = 1
       ) OR (SELECT count(*) FROM release_memory_unit WHERE version = 1) <> 5
         OR (SELECT count(*) FROM revision_provenance WHERE field_key = 'wording') <> 5 THEN
        RAISE EXCEPTION 'v1 backfill did not preserve revision, status and provenance';
    END IF;
END
$$;
\echo PASS C01 v1 backfill across vocabulary, Kanji and grammar

DO $$
BEGIN
    BEGIN
        UPDATE release_sense_version SET revision_id = 'revision-kanji-v1'
        WHERE version = 1 AND sense_id = 'sense-vocab';
        RAISE EXCEPTION 'cross-sense revision accepted';
    EXCEPTION WHEN foreign_key_violation THEN
        NULL;
    END;
    BEGIN
        INSERT INTO revision_provenance VALUES ('revision-vocab-v1', 'reading', 'unknown-source');
        RAISE EXCEPTION 'unknown provenance accepted';
    EXCEPTION WHEN foreign_key_violation THEN
        NULL;
    END;
END
$$;
\echo PASS C02 foreign keys bind revision and provenance

BEGIN;
INSERT INTO source VALUES ('fixture-source-v2', 'test-upstream-v2', 'FIXTURE', 'Synthetic revision');
INSERT INTO content_release VALUES (2);
INSERT INTO sense_revision VALUES
    ('revision-vocab-v2', 'sense-vocab', 'fixture-source-v2', 'Vocabulary wording v2', 'approved');
INSERT INTO revision_provenance VALUES ('revision-vocab-v2', 'wording', 'fixture-source-v2');
INSERT INTO memory_unit VALUES ('unit-vocab-production', 'sense-vocab', 'production');
INSERT INTO release_sense_version VALUES
    (2, 'sense-vocab', 'revision-vocab-v2', 'active'),
    (2, 'sense-kanji', 'revision-kanji-v1', 'active'),
    (2, 'sense-grammar', 'revision-grammar-v1', 'retired');
INSERT INTO release_memory_unit
SELECT r.version, unit.id, r.sense_id
FROM release_sense_version AS r JOIN memory_unit AS unit ON unit.sense_id = r.sense_id
WHERE r.version = 2;
INSERT INTO knowledge_relation VALUES
    (1, 'item-vocab', 'item-kanji', 'prerequisite', 'fixture-source'),
    (2, 'item-kanji', 'item-vocab', 'prerequisite', 'fixture-source'),
    (2, 'item-vocab', 'item-grammar', 'related', 'fixture-source');
COMMIT;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM release_prerequisite_cycle) THEN
        RAISE EXCEPTION 'valid versioned graph incorrectly reported a cycle';
    END IF;
    BEGIN
        INSERT INTO knowledge_relation VALUES
            (2, 'item-vocab', 'item-kanji', 'prerequisite', 'fixture-source');
        IF EXISTS (SELECT 1 FROM release_prerequisite_cycle WHERE version = 2) THEN
            RAISE EXCEPTION 'candidate graph contains a cycle' USING ERRCODE = 'P0002';
        END IF;
        RAISE EXCEPTION 'cyclic candidate escaped validation';
    EXCEPTION WHEN SQLSTATE 'P0002' THEN
        NULL;
    END;
    IF (SELECT count(*) FROM knowledge_relation) <> 3 THEN
        RAISE EXCEPTION 'cycle validation did not roll back the candidate edge';
    END IF;
END
$$;
\echo PASS C03 prerequisites validate per release and reject cycles before publication

DO $$
DECLARE
    historical_revision text;
BEGIN
    -- A release rollback changes which pack an app reads, not an event's pinned version.
    SELECT p.revision_id INTO historical_revision
    FROM fixture_user_event AS e
    JOIN release_memory_unit AS u ON u.unit_id = e.memory_unit_id AND u.version = e.content_version
    JOIN release_sense_version AS p ON (p.version, p.sense_id) = (u.version, u.sense_id)
    WHERE e.event_id = 'pending-1';
    IF historical_revision IS DISTINCT FROM 'revision-vocab-v1'
       OR (SELECT revision_id FROM release_sense_version
           WHERE version = 2 AND sense_id = 'sense-vocab') IS DISTINCT FROM 'revision-vocab-v2'
       OR (SELECT status FROM release_sense_version
           WHERE version = 2 AND sense_id = 'sense-grammar') IS DISTINCT FROM 'retired'
       OR (SELECT payload FROM fixture_user_event WHERE event_id = 'pending-1')
          IS DISTINCT FROM '{"eventId":"pending-1","memoryUnitId":"unit-vocab","contentVersion":1}'::jsonb
       OR (SELECT count(*) FROM fixture_user_event) <> 1 THEN
        RAISE EXCEPTION 'history, version or pending event changed';
    END IF;
END
$$;
\echo PASS C04 versioned history and outbox survive candidate publication

BEGIN;
INSERT INTO sense VALUES
    ('sense-split-a', 'item-grammar', 'meaning-split-a'),
    ('sense-split-b', 'item-grammar', 'meaning-split-b'),
    ('sense-merge', 'item-vocab', 'meaning-merge');
INSERT INTO memory_unit VALUES
    ('unit-split-a', 'sense-split-a', 'usage'),
    ('unit-split-b', 'sense-split-b', 'usage'),
    ('unit-merge', 'sense-merge', 'meaning');
INSERT INTO sense_revision VALUES
    ('revision-split-a', 'sense-split-a', 'fixture-source-v2', 'First grammar meaning', 'approved'),
    ('revision-split-b', 'sense-split-b', 'fixture-source-v2', 'Second grammar meaning', 'approved'),
    ('revision-merge', 'sense-merge', 'fixture-source-v2', 'Merged meaning', 'approved');
INSERT INTO revision_provenance
SELECT id, 'wording', source_id FROM sense_revision
WHERE id IN ('revision-split-a', 'revision-split-b', 'revision-merge');
INSERT INTO release_sense_version VALUES
    (2, 'sense-split-a', 'revision-split-a', 'active'),
    (2, 'sense-split-b', 'revision-split-b', 'active'),
    (2, 'sense-merge', 'revision-merge', 'active'),
    (2, 'sense-merge-a', 'revision-merge-a', 'retired'),
    (2, 'sense-merge-b', 'revision-merge-b', 'retired');
INSERT INTO release_memory_unit
SELECT r.version, unit.id, r.sense_id
FROM release_sense_version AS r JOIN memory_unit AS unit ON unit.sense_id = r.sense_id
WHERE r.version = 2 AND r.sense_id IN
    ('sense-split-a', 'sense-split-b', 'sense-merge', 'sense-merge-a', 'sense-merge-b');
INSERT INTO sense_transition VALUES
    (1, 'sense-grammar', 2, 'sense-split-a', 'split'),
    (1, 'sense-grammar', 2, 'sense-split-b', 'split'),
    (1, 'sense-merge-a', 2, 'sense-merge', 'merge'),
    (1, 'sense-merge-b', 2, 'sense-merge', 'merge');
INSERT INTO fixture_user_event VALUES
    ('pending-2', 'unit-split-a', 2,
     '{"eventId":"pending-2","memoryUnitId":"unit-split-a","contentVersion":2}');
COMMIT;

DO $$
BEGIN
    BEGIN
        INSERT INTO sense_transition VALUES (1, 'sense-grammar', 2, 'missing-target', 'split');
        RAISE EXCEPTION 'transition accepted a missing target';
    EXCEPTION WHEN foreign_key_violation THEN
        NULL;
    END;
    BEGIN
        INSERT INTO sense_transition VALUES (2, 'sense-split-a', 1, 'sense-grammar', 'split');
        RAISE EXCEPTION 'transition accepted a backward link';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;
END
$$;

BEGIN;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM invalid_sense_transition) THEN
        RAISE EXCEPTION 'valid split/merge links flagged';
    END IF;
    UPDATE release_sense_version SET status = 'active'
    WHERE version = 2 AND sense_id = 'sense-grammar';
    UPDATE release_sense_version SET status = 'retired'
    WHERE version = 2 AND sense_id = 'sense-merge';
    INSERT INTO sense_transition VALUES (1, 'sense-merge-a', 2, 'sense-kanji', 'merge');
    IF (SELECT count(*) FROM invalid_sense_transition) <> 5 THEN
        RAISE EXCEPTION 'transition validation missed active source, retired target or reused target';
    END IF;
END
$$;
ROLLBACK;
\echo PASS C07 split and merge link new active identities and keep retired sources

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM release_memory_unit WHERE version = 1 AND unit_id = 'unit-vocab-production'
    ) OR NOT EXISTS (
        SELECT 1 FROM release_memory_unit WHERE version = 2 AND unit_id = 'unit-vocab-production'
    ) THEN
        RAISE EXCEPTION 'later unit must not leak into v1';
    END IF;
    BEGIN
        INSERT INTO release_memory_unit VALUES (1, 'unit-vocab-production', 'sense-kanji');
        RAISE EXCEPTION 'wrong sense accepted for released unit';
    EXCEPTION WHEN foreign_key_violation THEN
        NULL;
    END;
END
$$;
\echo PASS C09 release membership stays pinned when an existing sense gains a unit
