-- FIN-004-BE: draft invoices and credit notes (D-092). An invoice copies the accepted quotation version's stored
-- customer pricing (lines, tax lines, totals) and is never re-priced. Invoices, lines, credit notes and credit
-- note lines are immutable (triggers refuse UPDATE, DELETE and TRUNCATE). The GST registration address is an
-- append-only history (the latest row wins). Numbers are gapless per organisation, document type, draft flag and
-- financial year, taken under a row lock (DocumentCounter). While FinancialSetting.productionInvoicingEnabled is
-- false (FINANCIAL_AND_GST_RULES §8) every document is a draft.

-- CreateEnum
CREATE TYPE "InvoiceDocumentType" AS ENUM ('INVOICE', 'CREDIT_NOTE');

-- CreateEnum
CREATE TYPE "CreditNoteKind" AS ENUM ('FULL', 'PARTIAL');

-- CreateTable
CREATE TABLE "GstRegistrationAddress" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "gstRegistrationId" UUID NOT NULL,
    "line1" TEXT NOT NULL,
    "line2" TEXT,
    "city" TEXT NOT NULL,
    "pincode" CHAR(6) NOT NULL,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GstRegistrationAddress_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "GstRegistrationAddress_line1_check" CHECK (btrim("line1") <> '' AND char_length("line1") <= 120),
    CONSTRAINT "GstRegistrationAddress_line2_check" CHECK ("line2" IS NULL OR (btrim("line2") <> '' AND char_length("line2") <= 120)),
    CONSTRAINT "GstRegistrationAddress_city_check" CHECK (btrim("city") <> '' AND char_length("city") <= 60),
    CONSTRAINT "GstRegistrationAddress_pincode_check" CHECK ("pincode" ~ '^[1-9][0-9]{5}$')
);

-- CreateTable
CREATE TABLE "DocumentCounter" (
    "organizationId" UUID NOT NULL,
    "documentType" "InvoiceDocumentType" NOT NULL,
    "draft" BOOLEAN NOT NULL,
    "fy" TEXT NOT NULL,
    "lastSeq" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "DocumentCounter_pkey" PRIMARY KEY ("organizationId", "documentType", "draft", "fy"),
    CONSTRAINT "DocumentCounter_lastSeq_check" CHECK ("lastSeq" >= 0),
    CONSTRAINT "DocumentCounter_fy_check" CHECK ("fy" ~ '^[0-9]{4}-[0-9]{2}$')
);

-- CreateTable
CREATE TABLE "Invoice" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "bookingId" UUID NOT NULL,
    "quotationVersionId" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "fy" TEXT NOT NULL,
    "invoiceDate" DATE NOT NULL,
    "draft" BOOLEAN NOT NULL,
    "estimate" BOOLEAN NOT NULL,
    "supplyModel" "SupplyModel" NOT NULL,
    "placeOfSupplyStateCode" CHAR(2) NOT NULL,
    "sellerSnapshot" JSONB NOT NULL,
    "buyerSnapshot" JSONB NOT NULL,
    "taxablePaise" BIGINT NOT NULL,
    "taxPaise" BIGINT NOT NULL,
    "totalPaise" BIGINT NOT NULL,
    "idempotencyKey" UUID NOT NULL,
    "requestHash" CHAR(64) NOT NULL,
    "issuedById" UUID NOT NULL,
    "issuedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Invoice_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Invoice_number_check" CHECK (btrim("number") <> ''),
    CONSTRAINT "Invoice_fy_check" CHECK ("fy" ~ '^[0-9]{4}-[0-9]{2}$'),
    CONSTRAINT "Invoice_placeOfSupplyStateCode_check" CHECK ("placeOfSupplyStateCode" ~ '^[0-9]{2}$'),
    CONSTRAINT "Invoice_amounts_check" CHECK ("taxablePaise" >= 0 AND "taxPaise" >= 0 AND "totalPaise" >= 0),
    CONSTRAINT "Invoice_total_check" CHECK ("totalPaise" = "taxablePaise" + "taxPaise"),
    CONSTRAINT "Invoice_requestHash_check" CHECK ("requestHash" ~ '^[0-9a-f]{64}$')
);

-- CreateTable
CREATE TABLE "InvoiceLine" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "invoiceId" UUID NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "category" "PricingLineCategory" NOT NULL,
    "description" TEXT NOT NULL,
    "sac" CHAR(6),
    "quantity" INTEGER NOT NULL,
    "taxablePaise" BIGINT NOT NULL,
    "tax" JSONB NOT NULL,
    "taxPaise" BIGINT NOT NULL,
    "totalPaise" BIGINT NOT NULL,

    CONSTRAINT "InvoiceLine_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "InvoiceLine_lineNo_check" CHECK ("lineNo" >= 1),
    CONSTRAINT "InvoiceLine_quantity_check" CHECK ("quantity" >= 1),
    CONSTRAINT "InvoiceLine_sac_check" CHECK ("sac" IS NULL OR "sac" ~ '^[0-9]{6}$'),
    CONSTRAINT "InvoiceLine_amounts_check" CHECK ("taxablePaise" >= 0 AND "taxPaise" >= 0 AND "totalPaise" >= 0),
    CONSTRAINT "InvoiceLine_total_check" CHECK ("totalPaise" = "taxablePaise" + "taxPaise")
);

-- CreateTable
CREATE TABLE "CreditNote" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "invoiceId" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "fy" TEXT NOT NULL,
    "noteDate" DATE NOT NULL,
    "kind" "CreditNoteKind" NOT NULL,
    "reason" TEXT NOT NULL,
    "taxablePaise" BIGINT NOT NULL,
    "taxPaise" BIGINT NOT NULL,
    "totalPaise" BIGINT NOT NULL,
    "idempotencyKey" UUID NOT NULL,
    "requestHash" CHAR(64) NOT NULL,
    "issuedById" UUID NOT NULL,
    "issuedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CreditNote_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CreditNote_number_check" CHECK (btrim("number") <> ''),
    CONSTRAINT "CreditNote_fy_check" CHECK ("fy" ~ '^[0-9]{4}-[0-9]{2}$'),
    CONSTRAINT "CreditNote_reason_check" CHECK (char_length(btrim("reason")) >= 5 AND char_length("reason") <= 500),
    CONSTRAINT "CreditNote_amounts_check" CHECK ("taxablePaise" >= 0 AND "taxPaise" >= 0 AND "totalPaise" > 0),
    CONSTRAINT "CreditNote_total_check" CHECK ("totalPaise" = "taxablePaise" + "taxPaise"),
    CONSTRAINT "CreditNote_requestHash_check" CHECK ("requestHash" ~ '^[0-9a-f]{64}$')
);

-- CreateTable
CREATE TABLE "CreditNoteLine" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "creditNoteId" UUID NOT NULL,
    "invoiceLineId" UUID NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "category" "PricingLineCategory" NOT NULL,
    "description" TEXT NOT NULL,
    "sac" CHAR(6),
    "quantity" INTEGER NOT NULL,
    "taxablePaise" BIGINT NOT NULL,
    "tax" JSONB NOT NULL,
    "taxPaise" BIGINT NOT NULL,
    "totalPaise" BIGINT NOT NULL,

    CONSTRAINT "CreditNoteLine_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CreditNoteLine_lineNo_check" CHECK ("lineNo" >= 1),
    CONSTRAINT "CreditNoteLine_quantity_check" CHECK ("quantity" >= 1),
    CONSTRAINT "CreditNoteLine_sac_check" CHECK ("sac" IS NULL OR "sac" ~ '^[0-9]{6}$'),
    CONSTRAINT "CreditNoteLine_amounts_check" CHECK ("taxablePaise" >= 0 AND "taxPaise" >= 0 AND "totalPaise" >= 0),
    CONSTRAINT "CreditNoteLine_total_check" CHECK ("totalPaise" = "taxablePaise" + "taxPaise")
);

-- CreateIndex
CREATE UNIQUE INDEX "GstRegistration_id_organizationId_key" ON "GstRegistration"("id", "organizationId");
CREATE UNIQUE INDEX "GstRegistrationAddress_id_organizationId_key" ON "GstRegistrationAddress"("id", "organizationId");
CREATE INDEX "GstRegistrationAddress_organizationId_gstRegistrationId_cre_idx" ON "GstRegistrationAddress"("organizationId", "gstRegistrationId", "createdAt");

CREATE UNIQUE INDEX "Invoice_id_organizationId_key" ON "Invoice"("id", "organizationId");
CREATE UNIQUE INDEX "Invoice_organizationId_number_key" ON "Invoice"("organizationId", "number");
CREATE UNIQUE INDEX "Invoice_organizationId_idempotencyKey_key" ON "Invoice"("organizationId", "idempotencyKey");
CREATE INDEX "Invoice_organizationId_bookingId_idx" ON "Invoice"("organizationId", "bookingId");

CREATE UNIQUE INDEX "InvoiceLine_id_organizationId_key" ON "InvoiceLine"("id", "organizationId");
CREATE UNIQUE INDEX "InvoiceLine_invoiceId_lineNo_key" ON "InvoiceLine"("invoiceId", "lineNo");

CREATE UNIQUE INDEX "CreditNote_id_organizationId_key" ON "CreditNote"("id", "organizationId");
CREATE UNIQUE INDEX "CreditNote_organizationId_number_key" ON "CreditNote"("organizationId", "number");
CREATE UNIQUE INDEX "CreditNote_organizationId_idempotencyKey_key" ON "CreditNote"("organizationId", "idempotencyKey");
CREATE INDEX "CreditNote_organizationId_invoiceId_idx" ON "CreditNote"("organizationId", "invoiceId");

CREATE UNIQUE INDEX "CreditNoteLine_id_organizationId_key" ON "CreditNoteLine"("id", "organizationId");
CREATE UNIQUE INDEX "CreditNoteLine_creditNoteId_lineNo_key" ON "CreditNoteLine"("creditNoteId", "lineNo");
CREATE INDEX "CreditNoteLine_organizationId_invoiceLineId_idx" ON "CreditNoteLine"("organizationId", "invoiceLineId");

-- AddForeignKey
ALTER TABLE "GstRegistrationAddress" ADD CONSTRAINT "GstRegistrationAddress_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "GstRegistrationAddress" ADD CONSTRAINT "GstRegistrationAddress_gstRegistrationId_organizationId_fkey" FOREIGN KEY ("gstRegistrationId", "organizationId") REFERENCES "GstRegistration"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "GstRegistrationAddress" ADD CONSTRAINT "GstRegistrationAddress_createdById_organizationId_fkey" FOREIGN KEY ("createdById", "organizationId") REFERENCES "Employee"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "DocumentCounter" ADD CONSTRAINT "DocumentCounter_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_bookingId_organizationId_fkey" FOREIGN KEY ("bookingId", "organizationId") REFERENCES "Booking"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_quotationVersionId_organizationId_fkey" FOREIGN KEY ("quotationVersionId", "organizationId") REFERENCES "QuotationVersion"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_issuedById_organizationId_fkey" FOREIGN KEY ("issuedById", "organizationId") REFERENCES "Employee"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "InvoiceLine" ADD CONSTRAINT "InvoiceLine_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "InvoiceLine" ADD CONSTRAINT "InvoiceLine_invoiceId_organizationId_fkey" FOREIGN KEY ("invoiceId", "organizationId") REFERENCES "Invoice"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CreditNote" ADD CONSTRAINT "CreditNote_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CreditNote" ADD CONSTRAINT "CreditNote_invoiceId_organizationId_fkey" FOREIGN KEY ("invoiceId", "organizationId") REFERENCES "Invoice"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CreditNote" ADD CONSTRAINT "CreditNote_issuedById_organizationId_fkey" FOREIGN KEY ("issuedById", "organizationId") REFERENCES "Employee"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CreditNoteLine" ADD CONSTRAINT "CreditNoteLine_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CreditNoteLine" ADD CONSTRAINT "CreditNoteLine_creditNoteId_organizationId_fkey" FOREIGN KEY ("creditNoteId", "organizationId") REFERENCES "CreditNote"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CreditNoteLine" ADD CONSTRAINT "CreditNoteLine_invoiceLineId_organizationId_fkey" FOREIGN KEY ("invoiceLineId", "organizationId") REFERENCES "InvoiceLine"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Immutability: every table is append-only except DocumentCounter, whose counter only grows.
CREATE FUNCTION "fin4_refuse_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'invoices and credit notes are immutable (%)', TG_TABLE_NAME USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER "GstRegistrationAddress_append_only"
  BEFORE UPDATE OR DELETE ON "GstRegistrationAddress"
  FOR EACH ROW EXECUTE FUNCTION "fin4_refuse_change"();
CREATE TRIGGER "GstRegistrationAddress_no_truncate"
  BEFORE TRUNCATE ON "GstRegistrationAddress"
  FOR EACH STATEMENT EXECUTE FUNCTION "fin4_refuse_change"();

CREATE TRIGGER "Invoice_append_only"
  BEFORE UPDATE OR DELETE ON "Invoice"
  FOR EACH ROW EXECUTE FUNCTION "fin4_refuse_change"();
CREATE TRIGGER "Invoice_no_truncate"
  BEFORE TRUNCATE ON "Invoice"
  FOR EACH STATEMENT EXECUTE FUNCTION "fin4_refuse_change"();

CREATE TRIGGER "InvoiceLine_append_only"
  BEFORE UPDATE OR DELETE ON "InvoiceLine"
  FOR EACH ROW EXECUTE FUNCTION "fin4_refuse_change"();
CREATE TRIGGER "InvoiceLine_no_truncate"
  BEFORE TRUNCATE ON "InvoiceLine"
  FOR EACH STATEMENT EXECUTE FUNCTION "fin4_refuse_change"();

CREATE TRIGGER "CreditNote_append_only"
  BEFORE UPDATE OR DELETE ON "CreditNote"
  FOR EACH ROW EXECUTE FUNCTION "fin4_refuse_change"();
CREATE TRIGGER "CreditNote_no_truncate"
  BEFORE TRUNCATE ON "CreditNote"
  FOR EACH STATEMENT EXECUTE FUNCTION "fin4_refuse_change"();

CREATE TRIGGER "CreditNoteLine_append_only"
  BEFORE UPDATE OR DELETE ON "CreditNoteLine"
  FOR EACH ROW EXECUTE FUNCTION "fin4_refuse_change"();
CREATE TRIGGER "CreditNoteLine_no_truncate"
  BEFORE TRUNCATE ON "CreditNoteLine"
  FOR EACH STATEMENT EXECUTE FUNCTION "fin4_refuse_change"();

CREATE FUNCTION "fin4_counter_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a document counter is never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."lastSeq" < OLD."lastSeq"
     OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
     OR NEW."documentType" IS DISTINCT FROM OLD."documentType"
     OR NEW."draft" IS DISTINCT FROM OLD."draft"
     OR NEW."fy" IS DISTINCT FROM OLD."fy" THEN
    RAISE EXCEPTION 'a document counter only grows' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "DocumentCounter_guard"
  BEFORE UPDATE OR DELETE ON "DocumentCounter"
  FOR EACH ROW EXECUTE FUNCTION "fin4_counter_guard"();
CREATE TRIGGER "DocumentCounter_no_truncate"
  BEFORE TRUNCATE ON "DocumentCounter"
  FOR EACH STATEMENT EXECUTE FUNCTION "fin4_refuse_change"();

-- Invoice insert guard: the booking is of the organisation and its accepted version is the invoice's version; the
-- invoice is a draft unless production invoicing is on (the organisation's flag, FINANCIAL_AND_GST_RULES §8).
CREATE FUNCTION "fin4_invoice_insert_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_version UUID;
  v_on BOOLEAN;
BEGIN
  SELECT "quotationVersionId" INTO v_version FROM "Booking"
   WHERE "id" = NEW."bookingId" AND "organizationId" = NEW."organizationId";
  IF v_version IS DISTINCT FROM NEW."quotationVersionId" THEN
    RAISE EXCEPTION 'an invoice copies the accepted version of its booking' USING ERRCODE = 'check_violation';
  END IF;
  SELECT "productionInvoicingEnabled" INTO v_on FROM "FinancialSetting"
   WHERE "organizationId" = NEW."organizationId";
  IF NEW."draft" = false AND NOT COALESCE(v_on, false) THEN
    RAISE EXCEPTION 'production invoicing is off: the invoice must be a draft' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "Invoice_insert_guard"
  BEFORE INSERT ON "Invoice"
  FOR EACH ROW EXECUTE FUNCTION "fin4_invoice_insert_guard"();

-- Credit note insert guard (defence in depth; the service checks first and answers 422 exceeds_invoice_balance).
-- The invoice row is locked here, so concurrent notes on one invoice are serialised.
CREATE FUNCTION "fin4_credit_note_insert_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_total BIGINT;
  v_credited NUMERIC;
BEGIN
  SELECT "totalPaise" INTO v_total FROM "Invoice"
   WHERE "id" = NEW."invoiceId" AND "organizationId" = NEW."organizationId"
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a credit note refers to an invoice of its organisation' USING ERRCODE = 'check_violation';
  END IF;
  SELECT COALESCE(SUM("totalPaise"), 0) INTO v_credited FROM "CreditNote"
   WHERE "invoiceId" = NEW."invoiceId";
  IF v_credited + NEW."totalPaise" > v_total THEN
    RAISE EXCEPTION 'credit notes cannot exceed the invoice total' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "CreditNote_insert_guard"
  BEFORE INSERT ON "CreditNote"
  FOR EACH ROW EXECUTE FUNCTION "fin4_credit_note_insert_guard"();

-- A credit line belongs to its note's invoice (the invoice line's invoice is the note's invoice).
CREATE FUNCTION "fin4_credit_line_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_note_invoice UUID;
  v_line_invoice UUID;
BEGIN
  SELECT "invoiceId" INTO v_note_invoice FROM "CreditNote" WHERE "id" = NEW."creditNoteId";
  SELECT "invoiceId" INTO v_line_invoice FROM "InvoiceLine" WHERE "id" = NEW."invoiceLineId";
  IF v_note_invoice IS DISTINCT FROM v_line_invoice THEN
    RAISE EXCEPTION 'a credit line refers to a line of its note invoice' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "CreditNoteLine_line_guard"
  BEFORE INSERT ON "CreditNoteLine"
  FOR EACH ROW EXECUTE FUNCTION "fin4_credit_line_guard"();
