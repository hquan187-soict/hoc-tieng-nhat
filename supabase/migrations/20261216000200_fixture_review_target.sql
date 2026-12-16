-- Only the three reserved loopback fixture IDs. Other review targets keep their existing contract.
CREATE FUNCTION htn_private.check_fixture_review_target() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    IF NOT EXISTS (
        SELECT FROM htn_private.content_v2_release r
        CROSS JOIN LATERAL jsonb_array_elements(r.manifest->'bindings') b
        WHERE r.version = NEW.content_version
          AND b->'version' = to_jsonb(NEW.content_version)
          AND b->>'shortID' = NEW.body->>'questionRevisionId'
          AND b->>'unit' = NEW.memory_unit_id
          AND b->>'mode' = NEW.body->>'mode'
          AND b->>'key' = NEW.content_version || '/p14-fixture-e08/r' || NEW.content_version || '/listening'
    ) THEN
        RAISE EXCEPTION 'Invalid fixture target' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION htn_private.check_fixture_review_target() FROM PUBLIC;
CREATE TRIGGER check_fixture_review_target BEFORE INSERT ON public.review_event
FOR EACH ROW WHEN (NEW.body->>'questionRevisionId' ~ '^e08-10000000-0000-4000-8000-00000000000[123]$')
EXECUTE FUNCTION htn_private.check_fixture_review_target();
