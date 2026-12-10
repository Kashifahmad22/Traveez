-- FIN-001-BE: customer payments ledger (D-079). A payment is money the customer paid on one booking
-- (PENDING, RECEIVED or FAILED); a return is money given back (REFUND, partial or full) or a whole-payment
-- REVERSAL. Both tables are append-only: triggers refuse DELETE and TRUNCATE, and a payment changes only
-- once (PENDING -> RECEIVED or FAILED); its amount, method, dates and references never change. Receipt
-- numbers are gapless per organisation and given only when a payment becomes RECEIVED.

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN "lastReceiptSeq" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Organization" ADD CONSTRAINT "Organization_lastReceiptSeq_check" CHECK ("lastReceiptSeq" >= 0);

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('CASH', 'BANK_TRANSFER', 'UPI', 'CARD', 'CHEQUE', 'OTHER');
CREATE TYPE "PaymentStatus" AS ENUM ('PENDING', 'RECEIVED', 'FAILED');
CREATE TYPE "PaymentReturnKind" AS ENUM ('REFUND', 'REVERSAL');

-- CreateTable
CREATE TABLE "CustomerPayment" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "bookingId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "idempotencyKey" UUID NOT NULL,
    "status" "PaymentStatus" NOT NULL,
    "amountPaise" BIGINT NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "paidOn" DATE NOT NULL,
    "receivedOn" DATE,
    "reference" TEXT,
    "note" TEXT,
    "recordedById" UUID NOT NULL,
    "recordedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmedById" UUID,
    "confirmedAt" TIMESTAMPTZ(3),
    "failedById" UUID,
    "failedAt" TIMESTAMPTZ(3),
    "failureReason" TEXT,
    "receiptNumber" TEXT,
    "receiptSnapshot" JSONB,

    CONSTRAINT "CustomerPayment_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CustomerPayment_amountPaise_check" CHECK ("amountPaise" > 0),
    CONSTRAINT "CustomerPayment_receiptNumber_format_check" CHECK ("receiptNumber" IS NULL OR "receiptNumber" ~ '^R-[0-9]{4}-[0-9]{4,}$'),
    CONSTRAINT "CustomerPayment_receiptSnapshot_check" CHECK ("receiptSnapshot" IS NULL OR jsonb_typeof("receiptSnapshot") = 'object'),
    CONSTRAINT "CustomerPayment_reference_check" CHECK ("reference" IS NULL OR btrim("reference") <> ''),
    CONSTRAINT "CustomerPayment_pending_check" CHECK (
        "status" <> 'PENDING'
        OR ("receiptNumber" IS NULL AND "receivedOn" IS NULL AND "receiptSnapshot" IS NULL
            AND "confirmedById" IS NULL AND "confirmedAt" IS NULL
            AND "failedById" IS NULL AND "failedAt" IS NULL AND "failureReason" IS NULL)
    ),
    CONSTRAINT "CustomerPayment_received_check" CHECK (
        "status" <> 'RECEIVED'
        OR ("receiptNumber" IS NOT NULL AND "receivedOn" IS NOT NULL AND "receiptSnapshot" IS NOT NULL
            AND "confirmedById" IS NOT NULL AND "confirmedAt" IS NOT NULL
            AND "failedById" IS NULL AND "failedAt" IS NULL AND "failureReason" IS NULL)
    ),
    CONSTRAINT "CustomerPayment_failed_check" CHECK (
        "status" <> 'FAILED'
        OR ("failedById" IS NOT NULL AND "failedAt" IS NOT NULL
            AND "failureReason" IS NOT NULL AND btrim("failureReason") <> ''
            AND "receiptNumber" IS NULL AND "receivedOn" IS NULL AND "receiptSnapshot" IS NULL
            AND "confirmedById" IS NULL AND "confirmedAt" IS NULL)
    )
);

-- CreateTable
CREATE TABLE "CustomerPaymentReturn" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "paymentId" UUID NOT NULL,
    "bookingId" UUID NOT NULL,
    "idempotencyKey" UUID NOT NULL,
    "kind" "PaymentReturnKind" NOT NULL,
    "amountPaise" BIGINT NOT NULL,
    "method" "PaymentMethod",
    "returnedOn" DATE,
    "reference" TEXT,
    "reason" TEXT NOT NULL,
    "recordedById" UUID NOT NULL,
    "recordedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CustomerPaymentReturn_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CustomerPaymentReturn_amountPaise_check" CHECK ("amountPaise" > 0),
    CONSTRAINT "CustomerPaymentReturn_reason_check" CHECK (btrim("reason") <> ''),
    CONSTRAINT "CustomerPaymentReturn_reference_check" CHECK ("reference" IS NULL OR btrim("reference") <> ''),
    CONSTRAINT "CustomerPaymentReturn_kind_check" CHECK (
        ("kind" = 'REFUND' AND "method" IS NOT NULL AND "returnedOn" IS NOT NULL)
        OR ("kind" = 'REVERSAL' AND "method" IS NULL AND "returnedOn" IS NULL)
    )
);

-- CreateIndex
CREATE UNIQUE INDEX "CustomerPayment_id_organizationId_key" ON "CustomerPayment"("id", "organizationId");
CREATE UNIQUE INDEX "CustomerPayment_organizationId_idempotencyKey_key" ON "CustomerPayment"("organizationId", "idempotencyKey");
CREATE UNIQUE INDEX "CustomerPayment_organizationId_receiptNumber_key" ON "CustomerPayment"("organizationId", "receiptNumber");
CREATE INDEX "CustomerPayment_organizationId_bookingId_recordedAt_idx" ON "CustomerPayment"("organizationId", "bookingId", "recordedAt");

CREATE UNIQUE INDEX "CustomerPaymentReturn_id_organizationId_key" ON "CustomerPaymentReturn"("id", "organizationId");
CREATE UNIQUE INDEX "CustomerPaymentReturn_organizationId_idempotencyKey_key" ON "CustomerPaymentReturn"("organizationId", "idempotencyKey");
CREATE INDEX "CustomerPaymentReturn_organizationId_paymentId_recordedAt_idx" ON "CustomerPaymentReturn"("organizationId", "paymentId", "recordedAt");

-- AddForeignKey
ALTER TABLE "CustomerPayment" ADD CONSTRAINT "CustomerPayment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CustomerPayment" ADD CONSTRAINT "CustomerPayment_bookingId_organizationId_fkey" FOREIGN KEY ("bookingId", "organizationId") REFERENCES "Booking"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CustomerPayment" ADD CONSTRAINT "CustomerPayment_customerId_organizationId_fkey" FOREIGN KEY ("customerId", "organizationId") REFERENCES "Customer"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CustomerPayment" ADD CONSTRAINT "CustomerPayment_recordedById_organizationId_fkey" FOREIGN KEY ("recordedById", "organizationId") REFERENCES "Employee"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CustomerPayment" ADD CONSTRAINT "CustomerPayment_confirmedById_organizationId_fkey" FOREIGN KEY ("confirmedById", "organizationId") REFERENCES "Employee"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CustomerPayment" ADD CONSTRAINT "CustomerPayment_failedById_organizationId_fkey" FOREIGN KEY ("failedById", "organizationId") REFERENCES "Employee"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CustomerPaymentReturn" ADD CONSTRAINT "CustomerPaymentReturn_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CustomerPaymentReturn" ADD CONSTRAINT "CustomerPaymentReturn_paymentId_organizationId_fkey" FOREIGN KEY ("paymentId", "organizationId") REFERENCES "CustomerPayment"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CustomerPaymentReturn" ADD CONSTRAINT "CustomerPaymentReturn_bookingId_organizationId_fkey" FOREIGN KEY ("bookingId", "organizationId") REFERENCES "Booking"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CustomerPaymentReturn" ADD CONSTRAINT "CustomerPaymentReturn_recordedById_organizationId_fkey" FOREIGN KEY ("recordedById", "organizationId") REFERENCES "Employee"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Append-only ledger: DELETE and TRUNCATE are refused on both tables (and UPDATE on returns).
CREATE FUNCTION "payment_ledger_refuse"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'the payment ledger is append-only (%)', TG_TABLE_NAME USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER "CustomerPayment_no_truncate"
  BEFORE TRUNCATE ON "CustomerPayment"
  FOR EACH STATEMENT EXECUTE FUNCTION "payment_ledger_refuse"();

CREATE TRIGGER "CustomerPaymentReturn_no_truncate"
  BEFORE TRUNCATE ON "CustomerPaymentReturn"
  FOR EACH STATEMENT EXECUTE FUNCTION "payment_ledger_refuse"();

CREATE TRIGGER "CustomerPaymentReturn_append_only"
  BEFORE UPDATE OR DELETE ON "CustomerPaymentReturn"
  FOR EACH ROW EXECUTE FUNCTION "payment_ledger_refuse"();

-- Payment guard: a payment belongs to the customer of its booking (insert); it is never deleted; it changes
-- only once, PENDING -> RECEIVED or PENDING -> FAILED, and only its status and the receipt, confirmation and
-- failure columns move.
CREATE FUNCTION "customer_payment_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_customer UUID;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'customer payments cannot be deleted' USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    SELECT "customerId" INTO v_customer FROM "Booking"
     WHERE "id" = NEW."bookingId" AND "organizationId" = NEW."organizationId";
    IF v_customer IS DISTINCT FROM NEW."customerId" THEN
      RAISE EXCEPTION 'a payment belongs to the customer of its booking' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD."status" IS DISTINCT FROM 'PENDING' OR NEW."status" NOT IN ('RECEIVED', 'FAILED') THEN
    RAISE EXCEPTION 'a payment changes only from PENDING to RECEIVED or FAILED (payment %)', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id"
     OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
     OR NEW."bookingId" IS DISTINCT FROM OLD."bookingId"
     OR NEW."customerId" IS DISTINCT FROM OLD."customerId"
     OR NEW."idempotencyKey" IS DISTINCT FROM OLD."idempotencyKey"
     OR NEW."amountPaise" IS DISTINCT FROM OLD."amountPaise"
     OR NEW."method" IS DISTINCT FROM OLD."method"
     OR NEW."paidOn" IS DISTINCT FROM OLD."paidOn"
     OR NEW."reference" IS DISTINCT FROM OLD."reference"
     OR NEW."note" IS DISTINCT FROM OLD."note"
     OR NEW."recordedById" IS DISTINCT FROM OLD."recordedById"
     OR NEW."recordedAt" IS DISTINCT FROM OLD."recordedAt" THEN
    RAISE EXCEPTION 'a payment amount, method, dates and references never change (payment %)', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "CustomerPayment_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "CustomerPayment"
  FOR EACH ROW EXECUTE FUNCTION "customer_payment_guard"();

-- Return guard: the payment is RECEIVED, the same organisation and booking, and the returns never exceed it.
-- A REVERSAL is the whole payment and only when nothing was returned before. The payment row is locked here.
CREATE FUNCTION "customer_payment_return_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_status "PaymentStatus";
  v_amount BIGINT;
  v_booking UUID;
  v_returned NUMERIC;
  v_count BIGINT;
BEGIN
  SELECT "status", "amountPaise", "bookingId" INTO v_status, v_amount, v_booking
    FROM "CustomerPayment"
   WHERE "id" = NEW."paymentId" AND "organizationId" = NEW."organizationId"
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a return refers to a payment of its organisation' USING ERRCODE = 'check_violation';
  END IF;
  IF v_status IS DISTINCT FROM 'RECEIVED' THEN
    RAISE EXCEPTION 'only a RECEIVED payment can be refunded or reversed' USING ERRCODE = 'check_violation';
  END IF;
  IF v_booking IS DISTINCT FROM NEW."bookingId" THEN
    RAISE EXCEPTION 'a return belongs to the booking of its payment' USING ERRCODE = 'check_violation';
  END IF;

  SELECT COALESCE(SUM("amountPaise"), 0), COUNT(*) INTO v_returned, v_count
    FROM "CustomerPaymentReturn" WHERE "paymentId" = NEW."paymentId";
  IF v_returned + NEW."amountPaise" > v_amount THEN
    RAISE EXCEPTION 'returns exceed the payment amount' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."kind" = 'REVERSAL' AND (v_count > 0 OR NEW."amountPaise" <> v_amount) THEN
    RAISE EXCEPTION 'a reversal is the whole payment and only before any return' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "CustomerPaymentReturn_guard"
  BEFORE INSERT ON "CustomerPaymentReturn"
  FOR EACH ROW EXECUTE FUNCTION "customer_payment_return_guard"();
