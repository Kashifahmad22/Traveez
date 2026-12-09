-- QUO-002-BE: quotation PDF and manual WhatsApp sharing (D-077). Stored PDFs of APPROVED versions and
-- append-only share records. Nothing here changes an existing quotation row.

-- CreateEnum
CREATE TYPE "QuotationShareStatus" AS ENUM ('LINK_GENERATED', 'MARKED_SHARED');

-- CreateTable
CREATE TABLE "QuotationPdf" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "templateVersion" TEXT NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "content" BYTEA NOT NULL,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QuotationPdf_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "QuotationPdf_templateVersion_check" CHECK (length("templateVersion") > 0),
    CONSTRAINT "QuotationPdf_sha256_format_check" CHECK ("sha256" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "QuotationPdf_sizeBytes_check" CHECK ("sizeBytes" > 0 AND "sizeBytes" = octet_length("content"))
);

-- CreateTable
CREATE TABLE "QuotationShare" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "quotationId" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'WHATSAPP',
    "method" TEXT NOT NULL DEFAULT 'MANUAL_CLICK_TO_CHAT',
    "recipientPhoneE164" TEXT NOT NULL,
    "status" "QuotationShareStatus" NOT NULL DEFAULT 'LINK_GENERATED',
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "markedSharedById" UUID,
    "markedSharedAt" TIMESTAMPTZ(3),

    CONSTRAINT "QuotationShare_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "QuotationShare_channel_check" CHECK ("channel" = 'WHATSAPP'),
    CONSTRAINT "QuotationShare_method_check" CHECK ("method" = 'MANUAL_CLICK_TO_CHAT'),
    CONSTRAINT "QuotationShare_phone_format_check" CHECK ("recipientPhoneE164" ~ '^\+[1-9][0-9]{5,14}$'),
    CONSTRAINT "QuotationShare_status_marked_check" CHECK (
        ("status" = 'LINK_GENERATED' AND "markedSharedById" IS NULL AND "markedSharedAt" IS NULL)
        OR ("status" = 'MARKED_SHARED' AND "markedSharedById" IS NOT NULL AND "markedSharedAt" IS NOT NULL)
    )
);

-- CreateIndex
CREATE UNIQUE INDEX "QuotationPdf_id_organizationId_key" ON "QuotationPdf"("id", "organizationId");
CREATE UNIQUE INDEX "QuotationPdf_versionId_templateVersion_key" ON "QuotationPdf"("versionId", "templateVersion");
CREATE INDEX "QuotationPdf_organizationId_createdById_idx" ON "QuotationPdf"("organizationId", "createdById");

-- CreateIndex
CREATE UNIQUE INDEX "QuotationShare_id_organizationId_key" ON "QuotationShare"("id", "organizationId");
CREATE INDEX "QuotationShare_organizationId_quotationId_idx" ON "QuotationShare"("organizationId", "quotationId");
CREATE INDEX "QuotationShare_organizationId_createdById_idx" ON "QuotationShare"("organizationId", "createdById");

-- AddForeignKey
ALTER TABLE "QuotationPdf" ADD CONSTRAINT "QuotationPdf_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "QuotationPdf" ADD CONSTRAINT "QuotationPdf_versionId_organizationId_fkey" FOREIGN KEY ("versionId", "organizationId") REFERENCES "QuotationVersion"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "QuotationPdf" ADD CONSTRAINT "QuotationPdf_createdById_organizationId_fkey" FOREIGN KEY ("createdById", "organizationId") REFERENCES "Employee"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "QuotationShare" ADD CONSTRAINT "QuotationShare_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "QuotationShare" ADD CONSTRAINT "QuotationShare_quotationId_organizationId_fkey" FOREIGN KEY ("quotationId", "organizationId") REFERENCES "Quotation"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "QuotationShare" ADD CONSTRAINT "QuotationShare_versionId_organizationId_fkey" FOREIGN KEY ("versionId", "organizationId") REFERENCES "QuotationVersion"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "QuotationShare" ADD CONSTRAINT "QuotationShare_createdById_organizationId_fkey" FOREIGN KEY ("createdById", "organizationId") REFERENCES "Employee"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "QuotationShare" ADD CONSTRAINT "QuotationShare_markedSharedById_organizationId_fkey" FOREIGN KEY ("markedSharedById", "organizationId") REFERENCES "Employee"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Immutability (defence in depth behind the API). A stored PDF is never updated or deleted, and only
-- an APPROVED version may get one.
CREATE FUNCTION "quotation_pdf_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_state "QuotationState";
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'stored quotation PDFs are immutable' USING ERRCODE = 'check_violation';
  END IF;
  SELECT "state" INTO v_state FROM "QuotationVersion"
   WHERE "id" = NEW."versionId" AND "organizationId" = NEW."organizationId";
  IF v_state IS DISTINCT FROM 'APPROVED' THEN
    RAISE EXCEPTION 'a PDF can only be stored for an APPROVED quotation version' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "QuotationPdf_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "QuotationPdf"
  FOR EACH ROW EXECUTE FUNCTION "quotation_pdf_guard"();

-- Share records: inserted only for the APPROVED version of their own quotation, never deleted, and the
-- only change allowed is LINK_GENERATED → MARKED_SHARED with the two marked columns set.
CREATE FUNCTION "quotation_share_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_state "QuotationState";
  v_quotation UUID;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'quotation shares are append-only and cannot be deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT "state", "quotationId" INTO v_state, v_quotation FROM "QuotationVersion"
     WHERE "id" = NEW."versionId" AND "organizationId" = NEW."organizationId";
    IF v_state IS DISTINCT FROM 'APPROVED' OR v_quotation IS DISTINCT FROM NEW."quotationId" THEN
      RAISE EXCEPTION 'a share can only be recorded for the APPROVED version of its quotation' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD."status" = 'LINK_GENERATED' AND NEW."status" = 'MARKED_SHARED'
     AND (to_jsonb(NEW) - ARRAY['status', 'markedSharedById', 'markedSharedAt'])
       = (to_jsonb(OLD) - ARRAY['status', 'markedSharedById', 'markedSharedAt']) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'quotation share % can only be marked as shared once' , OLD."id" USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER "QuotationShare_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "QuotationShare"
  FOR EACH ROW EXECUTE FUNCTION "quotation_share_guard"();
