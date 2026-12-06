-- Hand-written (not generated): ORC-005 financial integrity rules Prisma cannot model (D-054).

-- 1. Exchange rates are append-only: the rate used by a historical quotation can never change.
CREATE OR REPLACE FUNCTION "exchange_rate_block_mutation"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'ExchangeRate is append-only; record a new rate instead'
    USING ERRCODE = 'restrict_violation';
END;
$$;
CREATE TRIGGER "ExchangeRate_block_update_delete"
  BEFORE UPDATE OR DELETE ON "ExchangeRate"
  FOR EACH ROW EXECUTE FUNCTION "exchange_rate_block_mutation"();
CREATE TRIGGER "ExchangeRate_block_truncate"
  BEFORE TRUNCATE ON "ExchangeRate"
  FOR EACH STATEMENT EXECUTE FUNCTION "exchange_rate_block_mutation"();

-- 2. Tax rules: approved/retired rules are immutable (only APPROVED → RETIRED, optionally ending
--    effectiveTo, is allowed); only drafts may be deleted; approval needs the recorded CA details;
--    approved date ranges of the same code never overlap.
CREATE OR REPLACE FUNCTION "tax_rule_integrity"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  overlapping boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'Only draft tax rules can be deleted' USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD."status" IN ('APPROVED', 'RETIRED') THEN
    IF NOT (OLD."status" = 'APPROVED' AND NEW."status" = 'RETIRED')
       OR (to_jsonb(NEW) - ARRAY['status', 'effectiveTo', 'updatedAt'])
          IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'effectiveTo', 'updatedAt'])
       OR (NEW."effectiveTo" IS NOT NULL AND NEW."effectiveTo" < NEW."effectiveFrom") THEN
      RAISE EXCEPTION 'Approved tax rules are immutable; only retirement is allowed'
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;

  IF NEW."status" = 'APPROVED' THEN
    IF NEW."caName" IS NULL OR NEW."caMembershipNumber" IS NULL OR NEW."caApprovalDate" IS NULL
       OR NEW."caApprovalReference" IS NULL OR NEW."approvalRecordedById" IS NULL
       OR NEW."approvalRecordedAt" IS NULL THEN
      RAISE EXCEPTION 'An approved tax rule must record the CA approval and who recorded it'
        USING ERRCODE = 'check_violation';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('ghar:tax-rule:' || NEW."organizationId"::text || ':' || NEW."code"));
    SELECT EXISTS (
      SELECT 1 FROM "TaxRule" r
       WHERE r."organizationId" = NEW."organizationId" AND r."code" = NEW."code"
         AND r."id" <> NEW."id" AND r."status" = 'APPROVED'
         AND daterange(r."effectiveFrom", r."effectiveTo", '[]')
             && daterange(NEW."effectiveFrom", NEW."effectiveTo", '[]')
    ) INTO overlapping;
    IF overlapping THEN
      RAISE EXCEPTION 'Approved tax rule dates overlap another approved version of %', NEW."code"
        USING ERRCODE = 'exclusion_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "TaxRule_integrity"
  BEFORE INSERT OR UPDATE OR DELETE ON "TaxRule"
  FOR EACH ROW EXECUTE FUNCTION "tax_rule_integrity"();

-- 3. At most one default GST registration per organisation.
CREATE OR REPLACE FUNCTION "gst_registration_single_default"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."isDefault" AND EXISTS (
    SELECT 1 FROM "GstRegistration" g
     WHERE g."organizationId" = NEW."organizationId" AND g."isDefault" AND g."id" <> NEW."id"
  ) THEN
    RAISE EXCEPTION 'Only one default GST registration per organisation'
      USING ERRCODE = 'unique_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "GstRegistration_single_default"
  BEFORE INSERT OR UPDATE ON "GstRegistration"
  FOR EACH ROW EXECUTE FUNCTION "gst_registration_single_default"();

-- 4. Production invoicing stays off until the CA signs off (FINANCIAL §8). Turning it on needs a
--    reviewed migration that removes this trigger; no API or setting can do it.
CREATE OR REPLACE FUNCTION "financial_setting_invoicing_off"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."productionInvoicingEnabled" THEN
    RAISE EXCEPTION 'Production invoicing cannot be enabled before CA sign-off'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "FinancialSetting_invoicing_off"
  BEFORE INSERT OR UPDATE ON "FinancialSetting"
  FOR EACH ROW EXECUTE FUNCTION "financial_setting_invoicing_off"();

-- 5. Every existing organisation gets its settings row (new ones get it from the seed).
INSERT INTO "FinancialSetting" ("organizationId", "updatedAt")
SELECT "id", CURRENT_TIMESTAMP FROM "Organization"
ON CONFLICT ("organizationId") DO NOTHING;
