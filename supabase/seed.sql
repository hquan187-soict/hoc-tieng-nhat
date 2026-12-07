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
INSERT INTO knowledge_item VALUES ('fixture-kanji', 'kanji'), ('fixture-grammar', 'grammar');
INSERT INTO release_knowledge_item (version, item_id, display_text, readings, formation, jlpt_level, source_id) VALUES
    (1, 'fixture-item', 'Mục từ thử nghiệm', '{}', NULL, 'N5', 'fixture-source'),
    (1, 'fixture-kanji', 'Chữ thử nghiệm', ARRAY['おん', 'くん'], NULL, 'N5', 'fixture-source'),
    (1, 'fixture-grammar', 'Mẫu thử nghiệm', '{}', 'Danh từ + mẫu giả', 'N5', 'fixture-source');
INSERT INTO knowledge_relation VALUES (1, 'fixture-kanji', 'fixture-item', 'related', 'fixture-source');
INSERT INTO content_release VALUES (2);
INSERT INTO sense_revision VALUES (
    'fixture-revision-v2', 'fixture-sense', 'fixture-source', 'Câu chữ thử nghiệm phiên bản 2', 'approved'
);
INSERT INTO memory_unit VALUES ('fixture-unit-v2', 'fixture-sense', 'production');
INSERT INTO release_sense_version VALUES (2, 'fixture-sense', 'fixture-revision-v2', 'active');
INSERT INTO release_memory_unit VALUES (2, 'fixture-unit', 'fixture-sense'), (2, 'fixture-unit-v2', 'fixture-sense');
INSERT INTO revision_provenance VALUES ('fixture-revision-v2', 'wording', 'fixture-source');

-- The legacy upgrade fixture also loads this seed before the Auth config exists.
DO $$
BEGIN
    IF to_regclass('htn_private.auth_config') IS NOT NULL THEN
        INSERT INTO htn_private.auth_config (issuer) VALUES ('http://127.0.0.1:54321/auth/v1')
        ON CONFLICT (singleton) DO NOTHING;
    END IF;
END;
$$;
