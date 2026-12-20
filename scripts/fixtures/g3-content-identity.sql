-- G3/E02 research fixture. This is a SQLite content pack model, not a migration.
PRAGMA foreign_keys = ON;
PRAGMA user_version = 1;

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
    UNIQUE (sense_id, dimension)
);

CREATE TABLE sense_revision (
    id TEXT PRIMARY KEY NOT NULL,
    sense_id TEXT NOT NULL REFERENCES sense(id),
    source_id TEXT NOT NULL REFERENCES source(id),
    wording TEXT NOT NULL CHECK (length(trim(wording)) > 0),
    review_state TEXT NOT NULL CHECK (review_state = 'approved'),
    UNIQUE (sense_id, id)
);

CREATE TABLE release_sense (
    sense_id TEXT PRIMARY KEY NOT NULL REFERENCES sense(id),
    revision_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('active', 'retired')),
    FOREIGN KEY (sense_id, revision_id) REFERENCES sense_revision(sense_id, id)
);
