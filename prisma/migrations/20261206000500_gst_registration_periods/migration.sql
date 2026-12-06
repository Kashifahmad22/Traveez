-- ORC-005 hardening: GST registration effective periods (D-055).

-- AlterTable
ALTER TABLE "GstRegistration" ADD COLUMN "effectiveTo" DATE;

-- Hand-written integrity rules (not generated). They replace "GstRegistration_single_default", which
-- allowed only one default ever and so could not keep history (past, current and future defaults).
DROP TRIGGER "GstRegistration_single_default" ON "GstRegistration";
DROP FUNCTION "gst_registration_single_default"();

-- Semantics: a registration is in force on every day of [effectiveFrom, effectiveTo] (inclusive;
-- NULL effectiveTo = open-ended). A default registration supplies the agency state for pricing on
-- the days of its period. Default periods of one organisation never overlap. Rows are history: they
-- are never deleted and never rewritten, except that an open period may be ended once.
CREATE OR REPLACE FUNCTION "gst_registration_integrity"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  overlapping boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'GST registrations are history and cannot be deleted'
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD."effectiveTo" IS NOT NULL
       OR NEW."effectiveTo" IS NULL
       OR (to_jsonb(NEW) - 'effectiveTo') IS DISTINCT FROM (to_jsonb(OLD) - 'effectiveTo') THEN
      RAISE EXCEPTION 'GST registration is immutable except ending an open period once'
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;

  IF NEW."effectiveTo" IS NOT NULL AND NEW."effectiveTo" < NEW."effectiveFrom" THEN
    RAISE EXCEPTION 'GST registration period ends before it starts' USING ERRCODE = 'check_violation';
  END IF;

  IF NEW."isDefault" THEN
    -- Serialise default-period changes per organisation, so two concurrent writers cannot both pass.
    PERFORM pg_advisory_xact_lock(hashtext('ghar:gst-default:' || NEW."organizationId"::text));
    SELECT EXISTS (
      SELECT 1 FROM "GstRegistration" g
       WHERE g."organizationId" = NEW."organizationId" AND g."isDefault" AND g."id" <> NEW."id"
         AND daterange(g."effectiveFrom", g."effectiveTo", '[]')
             && daterange(NEW."effectiveFrom", NEW."effectiveTo", '[]')
    ) INTO overlapping;
    IF overlapping THEN
      RAISE EXCEPTION 'Default GST registration periods overlap' USING ERRCODE = 'exclusion_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "GstRegistration_integrity"
  BEFORE INSERT OR UPDATE OR DELETE ON "GstRegistration"
  FOR EACH ROW EXECUTE FUNCTION "gst_registration_integrity"();

CREATE OR REPLACE FUNCTION "gst_registration_block_truncate"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'GST registrations are history and cannot be deleted'
    USING ERRCODE = 'restrict_violation';
END;
$$;
CREATE TRIGGER "GstRegistration_block_truncate"
  BEFORE TRUNCATE ON "GstRegistration"
  FOR EACH STATEMENT EXECUTE FUNCTION "gst_registration_block_truncate"();
