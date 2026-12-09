-- QUO-001-BE: quotation engine (D-076). Quotations per itinerary option, numbered per organisation,
-- with immutable numbered versions. Money is BIGINT paise; engine output is stored as JSON.

-- CreateEnum
CREATE TYPE "QuotationState" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "QuotationApprovalReason" AS ENUM ('DISCOUNT_ABOVE_LIMIT', 'BELOW_MARGIN_FLOOR');

-- AlterTable: quotation number sequence (allocated under the organisation row lock, never reused)
ALTER TABLE "Organization" ADD COLUMN "lastQuotationSeq" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "Quotation" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "enquiryId" UUID NOT NULL,
    "itineraryId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "ownerId" UUID NOT NULL,
    "createdById" UUID NOT NULL,
    "departmentId" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Quotation_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Quotation_number_format_check" CHECK ("number" ~ '^Q-[0-9]{4}-[0-9]{4,}$'),
    CONSTRAINT "Quotation_version_check" CHECK ("version" >= 1)
);

-- CreateTable
CREATE TABLE "QuotationVersion" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "quotationId" UUID NOT NULL,
    "versionNo" INTEGER NOT NULL,
    "state" "QuotationState" NOT NULL DEFAULT 'DRAFT',
    "quoteDate" DATE,
    "validUntil" DATE,
    "inclusions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "exclusions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "termsText" TEXT,
    "paymentTermsText" TEXT,
    "notesToCustomer" TEXT,
    "supplyModel" "SupplyModel",
    "isOverseasPackage" BOOLEAN NOT NULL DEFAULT false,
    "quoteDiscount" JSONB,
    "targetGrandTotalPaise" BIGINT,
    "engineResult" JSONB,
    "itinerarySnapshot" JSONB,
    "customerName" TEXT,
    "approvalReasons" "QuotationApprovalReason"[] DEFAULT ARRAY[]::"QuotationApprovalReason"[],
    "decisionComment" TEXT,
    "finalizedById" UUID,
    "finalizedAt" TIMESTAMPTZ(3),
    "decidedById" UUID,
    "decidedAt" TIMESTAMPTZ(3),
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QuotationVersion_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "QuotationVersion_versionNo_check" CHECK ("versionNo" >= 1),
    CONSTRAINT "QuotationVersion_target_check" CHECK ("targetGrandTotalPaise" IS NULL OR "targetGrandTotalPaise" >= 0),
    CONSTRAINT "QuotationVersion_finalized_check" CHECK (
        "state" = 'DRAFT'
        OR ("finalizedAt" IS NOT NULL AND "finalizedById" IS NOT NULL AND "quoteDate" IS NOT NULL AND "engineResult" IS NOT NULL AND "itinerarySnapshot" IS NOT NULL)
    ),
    CONSTRAINT "QuotationVersion_rejected_check" CHECK (
        "state" <> 'REJECTED' OR ("decidedAt" IS NOT NULL AND "decidedById" IS NOT NULL AND "decisionComment" IS NOT NULL)
    ),
    CONSTRAINT "QuotationVersion_pending_check" CHECK (
        "state" <> 'PENDING_APPROVAL' OR cardinality("approvalReasons") > 0
    )
);

-- CreateTable
CREATE TABLE "QuotationLine" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "sortOrder" INTEGER NOT NULL,
    "category" "PricingLineCategory" NOT NULL,
    "description" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "costCurrency" TEXT,
    "unitCostMinor" BIGINT,
    "supplierTaxRuleCode" TEXT,
    "supplierPriceIncludesTax" BOOLEAN,
    "markup" JSONB,
    "discount" JSONB,
    "unitDays" INTEGER,
    "propertyStateCode" CHAR(2),

    CONSTRAINT "QuotationLine_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "QuotationLine_sortOrder_check" CHECK ("sortOrder" >= 0),
    CONSTRAINT "QuotationLine_quantity_check" CHECK ("quantity" >= 0),
    CONSTRAINT "QuotationLine_unitCost_check" CHECK ("unitCostMinor" IS NULL OR "unitCostMinor" >= 0),
    -- Pricing inputs are all set or all NULL (unpriced line).
    CONSTRAINT "QuotationLine_priced_all_or_none_check" CHECK (
        ("costCurrency" IS NULL) = ("unitCostMinor" IS NULL)
        AND ("unitCostMinor" IS NULL) = ("supplierPriceIncludesTax" IS NULL)
        AND ("supplierPriceIncludesTax" IS NULL) = ("markup" IS NULL)
    )
);

-- CreateIndex
CREATE UNIQUE INDEX "Quotation_id_organizationId_key" ON "Quotation"("id", "organizationId");
CREATE UNIQUE INDEX "Quotation_itineraryId_organizationId_key" ON "Quotation"("itineraryId", "organizationId");
CREATE UNIQUE INDEX "Quotation_organizationId_number_key" ON "Quotation"("organizationId", "number");
CREATE INDEX "Quotation_organizationId_enquiryId_idx" ON "Quotation"("organizationId", "enquiryId");
CREATE INDEX "Quotation_organizationId_ownerId_idx" ON "Quotation"("organizationId", "ownerId");
CREATE INDEX "Quotation_organizationId_createdById_idx" ON "Quotation"("organizationId", "createdById");

-- CreateIndex
CREATE UNIQUE INDEX "QuotationVersion_id_organizationId_key" ON "QuotationVersion"("id", "organizationId");
CREATE UNIQUE INDEX "QuotationVersion_quotationId_versionNo_key" ON "QuotationVersion"("quotationId", "versionNo");
CREATE INDEX "QuotationVersion_organizationId_createdById_idx" ON "QuotationVersion"("organizationId", "createdById");

-- CreateIndex
CREATE UNIQUE INDEX "QuotationLine_id_organizationId_key" ON "QuotationLine"("id", "organizationId");
CREATE UNIQUE INDEX "QuotationLine_versionId_sortOrder_key" ON "QuotationLine"("versionId", "sortOrder");

-- AddForeignKey
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_enquiryId_organizationId_fkey" FOREIGN KEY ("enquiryId", "organizationId") REFERENCES "Enquiry"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_itineraryId_organizationId_fkey" FOREIGN KEY ("itineraryId", "organizationId") REFERENCES "Itinerary"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_customerId_organizationId_fkey" FOREIGN KEY ("customerId", "organizationId") REFERENCES "Customer"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_ownerId_organizationId_fkey" FOREIGN KEY ("ownerId", "organizationId") REFERENCES "Employee"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_createdById_organizationId_fkey" FOREIGN KEY ("createdById", "organizationId") REFERENCES "Employee"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_departmentId_organizationId_fkey" FOREIGN KEY ("departmentId", "organizationId") REFERENCES "Department"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "QuotationVersion" ADD CONSTRAINT "QuotationVersion_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "QuotationVersion" ADD CONSTRAINT "QuotationVersion_quotationId_organizationId_fkey" FOREIGN KEY ("quotationId", "organizationId") REFERENCES "Quotation"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "QuotationVersion" ADD CONSTRAINT "QuotationVersion_createdById_organizationId_fkey" FOREIGN KEY ("createdById", "organizationId") REFERENCES "Employee"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "QuotationVersion" ADD CONSTRAINT "QuotationVersion_finalizedById_organizationId_fkey" FOREIGN KEY ("finalizedById", "organizationId") REFERENCES "Employee"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "QuotationVersion" ADD CONSTRAINT "QuotationVersion_decidedById_organizationId_fkey" FOREIGN KEY ("decidedById", "organizationId") REFERENCES "Employee"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "QuotationLine" ADD CONSTRAINT "QuotationLine_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "QuotationLine" ADD CONSTRAINT "QuotationLine_versionId_organizationId_fkey" FOREIGN KEY ("versionId", "organizationId") REFERENCES "QuotationVersion"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

-- Immutability (defence in depth behind the API): a finalised version (any state but DRAFT) can not be
-- updated or deleted, except for the decision columns of a PENDING_APPROVAL → APPROVED/REJECTED move.
CREATE FUNCTION "quotation_version_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."state" <> 'DRAFT' THEN
      RAISE EXCEPTION 'quotation version % is final and cannot be deleted', OLD."id" USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD."state" = 'DRAFT' THEN
    RETURN NEW;
  END IF;
  IF OLD."state" = 'PENDING_APPROVAL' AND NEW."state" IN ('APPROVED', 'REJECTED')
     AND (to_jsonb(NEW) - ARRAY['state', 'decidedById', 'decidedAt', 'decisionComment'])
       = (to_jsonb(OLD) - ARRAY['state', 'decidedById', 'decidedAt', 'decisionComment']) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'quotation version % is final and cannot be changed', OLD."id" USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER "QuotationVersion_guard"
  BEFORE UPDATE OR DELETE ON "QuotationVersion"
  FOR EACH ROW EXECUTE FUNCTION "quotation_version_guard"();

-- Lines are written only while their version is a DRAFT (cascade deletes of a DRAFT pass: the parent
-- row is already gone for them).
CREATE FUNCTION "quotation_line_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_state "QuotationState";
  v_id UUID;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_id := OLD."versionId";
  ELSE
    v_id := NEW."versionId";
  END IF;
  SELECT "state" INTO v_state FROM "QuotationVersion" WHERE "id" = v_id;
  IF FOUND AND v_state <> 'DRAFT' THEN
    RAISE EXCEPTION 'lines of a final quotation version can not be changed' USING ERRCODE = 'check_violation';
  END IF;
  -- An UPDATE must not move a line out of a final version either (OLD is checked as well as NEW).
  IF TG_OP = 'UPDATE' AND OLD."versionId" <> NEW."versionId" THEN
    SELECT "state" INTO v_state FROM "QuotationVersion" WHERE "id" = OLD."versionId";
    IF FOUND AND v_state <> 'DRAFT' THEN
      RAISE EXCEPTION 'lines of a final quotation version can not be changed' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "QuotationLine_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "QuotationLine"
  FOR EACH ROW EXECUTE FUNCTION "quotation_line_guard"();
