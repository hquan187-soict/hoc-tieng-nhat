-- Initial PostgreSQL catalog based on the two G3 content fixtures.

CREATE TABLE source (
    id TEXT PRIMARY KEY NOT NULL,
    upstream_key TEXT NOT NULL CHECK (length(trim(upstream_key)) > 0),
    license_code TEXT NOT NULL CHECK (length(trim(license_code)) > 0),
    attribution TEXT NOT NULL CHECK (length(trim(attribution)) > 0)
);

CREATE TABLE knowledge_item (
    id TEXT PRIMARY KEY NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('vocabulary', 'kanji', 'grammar'))
);

CREATE TABLE sense (
    id TEXT PRIMARY KEY NOT NULL,
    item_id TEXT NOT NULL REFERENCES knowledge_item(id),
    meaning_key TEXT NOT NULL CHECK (length(trim(meaning_key)) > 0),
    UNIQUE (item_id, meaning_key)
);

CREATE TABLE memory_unit (
    id TEXT PRIMARY KEY NOT NULL,
    sense_id TEXT NOT NULL REFERENCES sense(id),
    dimension TEXT NOT NULL CHECK (length(trim(dimension)) > 0),
    UNIQUE (sense_id, dimension),
    UNIQUE (sense_id, id)
);

CREATE TABLE sense_revision (
    id TEXT PRIMARY KEY NOT NULL,
    sense_id TEXT NOT NULL REFERENCES sense(id),
    source_id TEXT NOT NULL REFERENCES source(id),
    wording TEXT NOT NULL CHECK (length(trim(wording)) > 0),
    review_state TEXT NOT NULL CHECK (review_state = 'approved'),
    UNIQUE (sense_id, id)
);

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

-- Catalog access opens when a reviewed content release is published.
ALTER TABLE public.source ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.knowledge_item ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sense ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.memory_unit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sense_revision ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.content_release ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.release_sense_version ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.release_memory_unit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.revision_provenance ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sense_transition ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.knowledge_relation ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    public.source,
    public.knowledge_item,
    public.sense,
    public.memory_unit,
    public.sense_revision,
    public.content_release,
    public.release_sense_version,
    public.release_memory_unit,
    public.revision_provenance,
    public.sense_transition,
    public.knowledge_relation,
    public.invalid_sense_transition,
    public.release_prerequisite_cycle
FROM anon, authenticated;
