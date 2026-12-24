-- FIN-007-BE: TCS on overseas-package receipts (D-096, provisional until the CA answers FINANCIAL_AND_GST_RULES §9 Q5).
-- The TCS of a RECEIVED payment of a TCS booking is frozen on the payment row when it becomes RECEIVED (insert with
-- RECEIVED, or the confirm of a PENDING payment) and never changes afterwards. A REVERSAL cancels it in the register
-- and summary (no column change); a refund leaves it. PENDING and FAILED payments carry no TCS.

CREATE TYPE "PaymentTcsStatus" AS ENUM ('COLLECTED', 'RULE_NOT_CONFIGURED');

ALTER TABLE "CustomerPayment"
  ADD COLUMN "tcsStatus" "PaymentTcsStatus",
  ADD COLUMN "tcsRuleCode" TEXT,
  ADD COLUMN "tcsRateBps" INTEGER,
  ADD COLUMN "tcsBasePaise" BIGINT,
  ADD COLUMN "tcsPaise" BIGINT,
  ADD COLUMN "tcsEstimate" BOOLEAN;

-- The TCS columns are all null, or the payment is RECEIVED with a complete frozen TCS of one of the two shapes.
ALTER TABLE "CustomerPayment" ADD CONSTRAINT "CustomerPayment_tcs_shape_check" CHECK (
  (
    "tcsStatus" IS NULL AND "tcsRuleCode" IS NULL AND "tcsRateBps" IS NULL
    AND "tcsBasePaise" IS NULL AND "tcsPaise" IS NULL AND "tcsEstimate" IS NULL
  )
  OR (
    "status" = 'RECEIVED' AND "tcsStatus" = 'COLLECTED'
    AND "tcsRuleCode" IS NOT NULL AND "tcsRateBps" IS NOT NULL AND "tcsRateBps" BETWEEN 0 AND 10000
    AND "tcsBasePaise" IS NOT NULL AND "tcsBasePaise" > 0
    AND "tcsPaise" IS NOT NULL AND "tcsPaise" >= 0
    AND "tcsEstimate" IS NOT NULL
  )
  OR (
    "status" = 'RECEIVED' AND "tcsStatus" = 'RULE_NOT_CONFIGURED'
    AND "tcsRuleCode" IS NULL AND "tcsRateBps" IS NULL
    AND "tcsBasePaise" IS NOT NULL AND "tcsBasePaise" > 0
    AND "tcsPaise" IS NULL AND "tcsEstimate" IS NULL
  )
);

-- Payment guard, extended for FIN-007: the TCS columns are frozen once set (checked before the PENDING rule, so the
-- message names the TCS). Everything else is the FIN-001 guard, unchanged.
CREATE OR REPLACE FUNCTION "customer_payment_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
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

  IF OLD."tcsStatus" IS NOT NULL
     AND (NEW."tcsStatus" IS DISTINCT FROM OLD."tcsStatus"
       OR NEW."tcsRuleCode" IS DISTINCT FROM OLD."tcsRuleCode"
       OR NEW."tcsRateBps" IS DISTINCT FROM OLD."tcsRateBps"
       OR NEW."tcsBasePaise" IS DISTINCT FROM OLD."tcsBasePaise"
       OR NEW."tcsPaise" IS DISTINCT FROM OLD."tcsPaise"
       OR NEW."tcsEstimate" IS DISTINCT FROM OLD."tcsEstimate") THEN
    RAISE EXCEPTION 'the TCS on a payment is frozen once set (payment %)', OLD."id" USING ERRCODE = 'check_violation';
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
