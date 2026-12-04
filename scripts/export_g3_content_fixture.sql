-- Export only the disposable fixture catalog and its separate pending events.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM invalid_sense_transition) THEN
        RAISE EXCEPTION 'refusing to export invalid split or merge fixture';
    END IF;
END
$$;

SELECT jsonb_build_object(
    'version', release.version,
    'entries', (
        SELECT jsonb_agg(jsonb_build_object(
            'itemId', sense.item_id, 'senseId', r.sense_id, 'unitId', unit.unit_id,
            'revisionId', r.revision_id, 'wording', revision.wording, 'status', r.status,
            'sources', (
                SELECT jsonb_agg(jsonb_build_object(
                    'field', provenance.field_key, 'sourceId', source.id,
                    'upstreamKey', source.upstream_key, 'license', source.license_code,
                    'attribution', source.attribution
                ) ORDER BY provenance.field_key, source.id)
                FROM revision_provenance AS provenance
                JOIN source ON source.id = provenance.source_id
                WHERE provenance.revision_id = revision.id
            )
        ) ORDER BY unit.unit_id)
        FROM release_sense_version AS r
        JOIN sense ON sense.id = r.sense_id
        JOIN release_memory_unit AS unit ON (unit.version, unit.sense_id) = (r.version, r.sense_id)
        JOIN sense_revision AS revision ON revision.id = r.revision_id
        WHERE r.version = release.version
    ),
    'transitions', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
            'fromVersion', link.from_version, 'fromSenseId', link.from_sense_id,
            'toSenseId', link.to_sense_id, 'kind', link.kind
        ) ORDER BY link.kind, link.from_sense_id, link.to_sense_id)
        FROM sense_transition AS link WHERE link.to_version = release.version
    ), '[]'::jsonb)
)
FROM content_release AS release ORDER BY release.version;

SELECT jsonb_agg(payload ORDER BY event_id) FROM fixture_user_event;
