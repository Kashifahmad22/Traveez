-- FIN-008-BE: supplier bills and payments (D-091). A supplier bill is what a supplier charges the agency (its
-- number and date, currency and total in minor units; INR bills also the GST included and the ITC flag), optionally
-- linked to a booking and one of its services. Bills are never edited: a bill is cancelled once, with a reason,
-- while nothing is settled. Supplier payments and their reversals are append-only (triggers refuse UPDATE,
-- DELETE and TRUNCATE). A payment never exceeds the outstanding amount (checked again here, under the bill row
-- lock, as defence in depth; the application checks first and answers 422 exceeds_outstanding).

-- CreateTable
CREATE TABLE "SupplierBill" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "supplierId" UUID NOT NULL,
    "billNo" TEXT NOT NULL,
    "billNoNormalised" TEXT NOT NULL,
    "billDate" DATE NOT NULL,
    "dueDate" DATE,
    "currency" CHAR(3) NOT NULL,
    "amountMinor" BIGINT NOT NULL,
    "gstMinor" BIGINT,
    "itcEligible" BOOLEAN NOT NULL DEFAULT false,
    "bookingId" UUID,
    "bookingServiceId" UUID,
    "notes" TEXT,
    "cancelledAt" TIMESTAMPTZ(3),
    "cancellationReason" TEXT,
    "cancelledById" UUID,
    "createdById" UUID NOT NULL,
    "ownerDepartmentId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupplierBill_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SupplierBill_billNo_check" CHECK (btrim("billNo") <> '' AND char_length("billNo") <= 60),
    CONSTRAINT "SupplierBill_billNoNormalised_check" CHECK ("billNoNormalised" = lower(regexp_replace("billNo", '[ \t\n\r\f\v]+', '', 'g')) AND "billNoNormalised" <> ''),
    CONSTRAINT "SupplierBill_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
    CONSTRAINT "SupplierBill_dueDate_check" CHECK ("dueDate" IS NULL OR "dueDate" >= "billDate"),
    CONSTRAINT "SupplierBill_amountMinor_check" CHECK ("amountMinor" > 0),
    CONSTRAINT "SupplierBill_gst_check" CHECK (
        ("currency" = 'INR' AND "gstMinor" IS NOT NULL AND "gstMinor" BETWEEN 0 AND "amountMinor")
        OR ("currency" <> 'INR' AND "gstMinor" IS NULL AND "itcEligible" = false)
    ),
    CONSTRAINT "SupplierBill_service_check" CHECK ("bookingServiceId" IS NULL OR "bookingId" IS NOT NULL),
    CONSTRAINT "SupplierBill_notes_check" CHECK ("notes" IS NULL OR btrim("notes") <> ''),
    CONSTRAINT "SupplierBill_cancel_check" CHECK (
        ("cancelledAt" IS NULL AND "cancellationReason" IS NULL AND "cancelledById" IS NULL)
        OR ("cancelledAt" IS NOT NULL AND "cancelledById" IS NOT NULL AND btrim("cancellationReason") <> '')
    )
);

-- CreateTable
CREATE TABLE "SupplierPayment" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "billId" UUID NOT NULL,
    "idempotencyKey" UUID NOT NULL,
    "amountMinor" BIGINT NOT NULL,
    "tdsMinor" BIGINT NOT NULL DEFAULT 0,
    "inrPaise" BIGINT,
    "paidOn" DATE NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "reference" TEXT NOT NULL,
    "notes" TEXT,
    "requestHash" CHAR(64) NOT NULL,
    "recordedById" UUID NOT NULL,
    "recordedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupplierPayment_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SupplierPayment_amountMinor_check" CHECK ("amountMinor" > 0),
    CONSTRAINT "SupplierPayment_tdsMinor_check" CHECK ("tdsMinor" >= 0),
    CONSTRAINT "SupplierPayment_inrPaise_check" CHECK ("inrPaise" IS NULL OR "inrPaise" > 0),
    CONSTRAINT "SupplierPayment_reference_check" CHECK (btrim("reference") <> '' AND char_length("reference") <= 100),
    CONSTRAINT "SupplierPayment_notes_check" CHECK ("notes" IS NULL OR btrim("notes") <> ''),
    CONSTRAINT "SupplierPayment_requestHash_check" CHECK ("requestHash" ~ '^[0-9a-f]{64}$')
);

-- CreateTable
CREATE TABLE "SupplierPaymentReversal" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "paymentId" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "reversedById" UUID NOT NULL,
    "reversedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupplierPaymentReversal_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SupplierPaymentReversal_reason_check" CHECK (char_length(btrim("reason")) >= 5 AND char_length("reason") <= 500)
);

-- CreateIndex
CREATE UNIQUE INDEX "SupplierBill_id_organizationId_key" ON "SupplierBill"("id", "organizationId");
-- A supplier's bill number is unique among its live (not cancelled) bills; case and spaces are ignored.
CREATE UNIQUE INDEX "SupplierBill_live_billNo_key" ON "SupplierBill"("organizationId", "supplierId", "billNoNormalised") WHERE "cancelledAt" IS NULL;
CREATE INDEX "SupplierBill_organizationId_supplierId_idx" ON "SupplierBill"("organizationId", "supplierId");
CREATE INDEX "SupplierBill_organizationId_bookingId_idx" ON "SupplierBill"("organizationId", "bookingId");
CREATE INDEX "SupplierBill_organizationId_billDate_idx" ON "SupplierBill"("organizationId", "billDate");
CREATE INDEX "SupplierBill_organizationId_createdById_idx" ON "SupplierBill"("organizationId", "createdById");

CREATE UNIQUE INDEX "SupplierPayment_id_organizationId_key" ON "SupplierPayment"("id", "organizationId");
CREATE UNIQUE INDEX "SupplierPayment_organizationId_idempotencyKey_key" ON "SupplierPayment"("organizationId", "idempotencyKey");
CREATE INDEX "SupplierPayment_organizationId_billId_recordedAt_idx" ON "SupplierPayment"("organizationId", "billId", "recordedAt");

CREATE UNIQUE INDEX "SupplierPaymentReversal_paymentId_key" ON "SupplierPaymentReversal"("paymentId");
CREATE UNIQUE INDEX "SupplierPaymentReversal_paymentId_organizationId_key" ON "SupplierPaymentReversal"("paymentId", "organizationId");
CREATE INDEX "SupplierPaymentReversal_organizationId_idx" ON "SupplierPaymentReversal"("organizationId");

-- AddForeignKey
ALTER TABLE "SupplierBill" ADD CONSTRAINT "SupplierBill_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SupplierBill" ADD CONSTRAINT "SupplierBill_supplierId_organizationId_fkey" FOREIGN KEY ("supplierId", "organizationId") REFERENCES "Supplier"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SupplierBill" ADD CONSTRAINT "SupplierBill_bookingId_organizationId_fkey" FOREIGN KEY ("bookingId", "organizationId") REFERENCES "Booking"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SupplierBill" ADD CONSTRAINT "SupplierBill_bookingServiceId_organizationId_fkey" FOREIGN KEY ("bookingServiceId", "organizationId") REFERENCES "BookingService"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SupplierBill" ADD CONSTRAINT "SupplierBill_createdById_organizationId_fkey" FOREIGN KEY ("createdById", "organizationId") REFERENCES "Employee"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SupplierBill" ADD CONSTRAINT "SupplierBill_cancelledById_organizationId_fkey" FOREIGN KEY ("cancelledById", "organizationId") REFERENCES "Employee"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SupplierBill" ADD CONSTRAINT "SupplierBill_ownerDepartmentId_organizationId_fkey" FOREIGN KEY ("ownerDepartmentId", "organizationId") REFERENCES "Department"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SupplierPayment" ADD CONSTRAINT "SupplierPayment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SupplierPayment" ADD CONSTRAINT "SupplierPayment_billId_organizationId_fkey" FOREIGN KEY ("billId", "organizationId") REFERENCES "SupplierBill"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SupplierPayment" ADD CONSTRAINT "SupplierPayment_recordedById_organizationId_fkey" FOREIGN KEY ("recordedById", "organizationId") REFERENCES "Employee"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SupplierPaymentReversal" ADD CONSTRAINT "SupplierPaymentReversal_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SupplierPaymentReversal" ADD CONSTRAINT "SupplierPaymentReversal_paymentId_organizationId_fkey" FOREIGN KEY ("paymentId", "organizationId") REFERENCES "SupplierPayment"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SupplierPaymentReversal" ADD CONSTRAINT "SupplierPaymentReversal_reversedById_organizationId_fkey" FOREIGN KEY ("reversedById", "organizationId") REFERENCES "Employee"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Bill guard: never deleted; created uncancelled; once cancelled it never changes again. Only the three cancel
-- columns may change, and only while nothing is settled (a payment not yet reversed counts as settled).
CREATE FUNCTION "supplier_bill_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_settled NUMERIC;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'supplier bills cannot be deleted' USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."cancelledAt" IS NOT NULL OR NEW."cancellationReason" IS NOT NULL OR NEW."cancelledById" IS NOT NULL THEN
      RAISE EXCEPTION 'a supplier bill starts uncancelled' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD."cancelledAt" IS NOT NULL THEN
    RAISE EXCEPTION 'a cancelled supplier bill never changes (bill %)', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."cancelledAt" IS NULL THEN
    RAISE EXCEPTION 'a supplier bill changes only by its cancellation (bill %)', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id"
     OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
     OR NEW."supplierId" IS DISTINCT FROM OLD."supplierId"
     OR NEW."billNo" IS DISTINCT FROM OLD."billNo"
     OR NEW."billNoNormalised" IS DISTINCT FROM OLD."billNoNormalised"
     OR NEW."billDate" IS DISTINCT FROM OLD."billDate"
     OR NEW."dueDate" IS DISTINCT FROM OLD."dueDate"
     OR NEW."currency" IS DISTINCT FROM OLD."currency"
     OR NEW."amountMinor" IS DISTINCT FROM OLD."amountMinor"
     OR NEW."gstMinor" IS DISTINCT FROM OLD."gstMinor"
     OR NEW."itcEligible" IS DISTINCT FROM OLD."itcEligible"
     OR NEW."bookingId" IS DISTINCT FROM OLD."bookingId"
     OR NEW."bookingServiceId" IS DISTINCT FROM OLD."bookingServiceId"
     OR NEW."notes" IS DISTINCT FROM OLD."notes"
     OR NEW."createdById" IS DISTINCT FROM OLD."createdById"
     OR NEW."ownerDepartmentId" IS DISTINCT FROM OLD."ownerDepartmentId"
     OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'a supplier bill changes only its cancellation (bill %)', OLD."id" USING ERRCODE = 'check_violation';
  END IF;

  SELECT COALESCE(SUM(p."amountMinor" + p."tdsMinor"), 0) INTO v_settled
    FROM "SupplierPayment" p
   WHERE p."billId" = OLD."id"
     AND NOT EXISTS (SELECT 1 FROM "SupplierPaymentReversal" r WHERE r."paymentId" = p."id");
  IF v_settled <> 0 THEN
    RAISE EXCEPTION 'a supplier bill with settled payments cannot be cancelled (bill %)', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "SupplierBill_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "SupplierBill"
  FOR EACH ROW EXECUTE FUNCTION "supplier_bill_guard"();

CREATE FUNCTION "supplier_ledger_refuse"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'the supplier payment ledger is append-only (%)', TG_TABLE_NAME USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER "SupplierBill_no_truncate"
  BEFORE TRUNCATE ON "SupplierBill"
  FOR EACH STATEMENT EXECUTE FUNCTION "supplier_ledger_refuse"();

CREATE TRIGGER "SupplierPayment_append_only"
  BEFORE UPDATE OR DELETE ON "SupplierPayment"
  FOR EACH ROW EXECUTE FUNCTION "supplier_ledger_refuse"();

CREATE TRIGGER "SupplierPayment_no_truncate"
  BEFORE TRUNCATE ON "SupplierPayment"
  FOR EACH STATEMENT EXECUTE FUNCTION "supplier_ledger_refuse"();

CREATE TRIGGER "SupplierPaymentReversal_append_only"
  BEFORE UPDATE OR DELETE ON "SupplierPaymentReversal"
  FOR EACH ROW EXECUTE FUNCTION "supplier_ledger_refuse"();

CREATE TRIGGER "SupplierPaymentReversal_no_truncate"
  BEFORE TRUNCATE ON "SupplierPaymentReversal"
  FOR EACH STATEMENT EXECUTE FUNCTION "supplier_ledger_refuse"();

-- Payment guard (insert only): the bill is live, the bill's currency decides inrPaise and TDS (INR: no inrPaise,
-- TDS allowed; foreign: inrPaise required, TDS zero), and settled + amount + TDS never exceeds the bill total.
-- The bill row is locked here, so concurrent payments on one bill are serialised.
CREATE FUNCTION "supplier_payment_insert_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_currency TEXT;
  v_amount BIGINT;
  v_cancelled TIMESTAMPTZ;
  v_settled NUMERIC;
BEGIN
  SELECT "currency", "amountMinor", "cancelledAt" INTO v_currency, v_amount, v_cancelled
    FROM "SupplierBill"
   WHERE "id" = NEW."billId" AND "organizationId" = NEW."organizationId"
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a payment refers to a bill of its organisation' USING ERRCODE = 'check_violation';
  END IF;
  IF v_cancelled IS NOT NULL THEN
    RAISE EXCEPTION 'a cancelled supplier bill takes no payment' USING ERRCODE = 'check_violation';
  END IF;
  IF v_currency = 'INR' THEN
    IF NEW."inrPaise" IS NOT NULL THEN
      RAISE EXCEPTION 'an INR bill takes no inrPaise' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW."inrPaise" IS NULL THEN
      RAISE EXCEPTION 'a foreign-currency bill needs the INR paid' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."tdsMinor" <> 0 THEN
      RAISE EXCEPTION 'TDS is recorded on INR bills only' USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  SELECT COALESCE(SUM(p."amountMinor" + p."tdsMinor"), 0) INTO v_settled
    FROM "SupplierPayment" p
   WHERE p."billId" = NEW."billId"
     AND NOT EXISTS (SELECT 1 FROM "SupplierPaymentReversal" r WHERE r."paymentId" = p."id");
  IF v_settled + NEW."amountMinor" + NEW."tdsMinor" > v_amount THEN
    RAISE EXCEPTION 'payments cannot exceed the outstanding amount of the bill' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "SupplierPayment_insert_guard"
  BEFORE INSERT ON "SupplierPayment"
  FOR EACH ROW EXECUTE FUNCTION "supplier_payment_insert_guard"();

-- Service of a booking: a bill's service must belong to the bill's booking (the service FK is organisation-wide).
CREATE FUNCTION "supplier_bill_service_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_booking UUID;
BEGIN
  IF NEW."bookingServiceId" IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT "bookingId" INTO v_booking FROM "BookingService"
   WHERE "id" = NEW."bookingServiceId" AND "organizationId" = NEW."organizationId";
  IF v_booking IS DISTINCT FROM NEW."bookingId" THEN
    RAISE EXCEPTION 'a bill service belongs to the bill booking' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "SupplierBill_service_guard"
  BEFORE INSERT ON "SupplierBill"
  FOR EACH ROW EXECUTE FUNCTION "supplier_bill_service_guard"();
