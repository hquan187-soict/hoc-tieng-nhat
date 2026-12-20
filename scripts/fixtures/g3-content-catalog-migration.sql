-- E02/D30 candidate for the synthetic v1 content catalog. Review before product use.
BEGIN;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM memory_unit AS u
        WHERE NOT EXISTS (SELECT 1 FROM release_sense AS r WHERE r.sense_id = u.sense_id)
    ) THEN
        RAISE EXCEPTION 'v1 memory unit has no released revision';
    END IF;
END
$$;

CREATE TABLE content_release (
    version integer PRIMARY KEY CHECK (version > 0)
);

CREATE TABLE release_sense_version (
    version integer NOT NULL REFERENCES content_release(version),
    sense_id text NOT NULL REFERENCES sense(id),
    revision_id text NOT NULL,
    status text NOT NULL CHECK (status IN ('active', 'retired')),
    PRIMARY KEY (version, sense_id),
    FOREIGN KEY (sense_id, revision_id) REFERENCES sense_revision(sense_id, id)
);

ALTER TABLE memory_unit ADD UNIQUE (sense_id, id);
CREATE TABLE release_memory_unit (
    version integer NOT NULL,
    unit_id text NOT NULL,
    sense_id text NOT NULL,
    PRIMARY KEY (version, unit_id),
    FOREIGN KEY (version, sense_id) REFERENCES release_sense_version(version, sense_id),
    FOREIGN KEY (sense_id, unit_id) REFERENCES memory_unit(sense_id, id)
);

CREATE TABLE revision_provenance (
    revision_id text NOT NULL REFERENCES sense_revision(id),
    field_key text NOT NULL CHECK (length(trim(field_key)) > 0),
    source_id text NOT NULL REFERENCES source(id),
    PRIMARY KEY (revision_id, field_key, source_id)
);

CREATE TABLE sense_transition (
    from_version integer NOT NULL,
    from_sense_id text NOT NULL,
    to_version integer NOT NULL,
    to_sense_id text NOT NULL,
    kind text NOT NULL CHECK (kind IN ('split', 'merge')),
    PRIMARY KEY (from_version, from_sense_id, to_version, to_sense_id),
    FOREIGN KEY (from_version, from_sense_id) REFERENCES release_sense_version(version, sense_id),
    FOREIGN KEY (to_version, to_sense_id) REFERENCES release_sense_version(version, sense_id),
    CHECK (from_version < to_version AND from_sense_id <> to_sense_id)
);

-- Review this invariant before exporting a synthetic release.
CREATE VIEW invalid_sense_transition AS
SELECT link.*
FROM sense_transition AS link
JOIN release_sense_version AS target
  ON (target.version, target.sense_id) = (link.to_version, link.to_sense_id)
LEFT JOIN release_sense_version AS retired
  ON (retired.version, retired.sense_id) = (link.to_version, link.from_sense_id)
WHERE retired.status IS DISTINCT FROM 'retired' OR target.status <> 'active'
   OR EXISTS (
       SELECT 1 FROM release_sense_version AS prior
       WHERE prior.version < link.to_version AND prior.sense_id = link.to_sense_id
   );

CREATE TABLE knowledge_relation (
    version integer NOT NULL REFERENCES content_release(version),
    from_item_id text NOT NULL REFERENCES knowledge_item(id),
    to_item_id text NOT NULL REFERENCES knowledge_item(id),
    kind text NOT NULL CHECK (kind IN ('related', 'prerequisite')),
    source_id text NOT NULL REFERENCES source(id),
    PRIMARY KEY (version, from_item_id, to_item_id, kind),
    CHECK (from_item_id <> to_item_id)
);

-- shortcut: validation runs at publication under one writer; revisit with concurrent CMS writers.
CREATE VIEW release_prerequisite_cycle AS
WITH RECURSIVE reachable(version, origin, target) AS (
    SELECT version, from_item_id, to_item_id
    FROM knowledge_relation WHERE kind = 'prerequisite'
    UNION
    SELECT r.version, r.origin, e.to_item_id
    FROM reachable AS r
    JOIN knowledge_relation AS e
      ON e.version = r.version AND e.from_item_id = r.target
    WHERE e.kind = 'prerequisite'
)
SELECT version, origin AS item_id FROM reachable WHERE origin = target;

INSERT INTO content_release VALUES (1);
INSERT INTO release_sense_version (version, sense_id, revision_id, status)
SELECT 1, sense_id, revision_id, status FROM release_sense;
INSERT INTO release_memory_unit (version, unit_id, sense_id)
SELECT 1, id, sense_id FROM memory_unit;
INSERT INTO revision_provenance (revision_id, field_key, source_id)
SELECT id, 'wording', source_id FROM sense_revision;

COMMIT;
