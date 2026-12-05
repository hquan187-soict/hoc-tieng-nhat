-- Disposable local catalog for development and migration checks.
INSERT INTO source VALUES ('fixture-source', 'synthetic', 'FIXTURE', 'Dữ liệu giả');
INSERT INTO knowledge_item VALUES ('fixture-item', 'vocabulary');
INSERT INTO sense VALUES ('fixture-sense', 'fixture-item', 'fixture-meaning');
INSERT INTO memory_unit VALUES ('fixture-unit', 'fixture-sense', 'meaning');
INSERT INTO sense_revision VALUES (
    'fixture-revision', 'fixture-sense', 'fixture-source', 'Mục từ thử nghiệm', 'approved'
);
INSERT INTO content_release VALUES (1);
INSERT INTO release_sense_version VALUES (1, 'fixture-sense', 'fixture-revision', 'active');
INSERT INTO release_memory_unit VALUES (1, 'fixture-unit', 'fixture-sense');
INSERT INTO revision_provenance VALUES ('fixture-revision', 'wording', 'fixture-source');
