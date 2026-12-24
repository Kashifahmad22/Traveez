-- FIN-006-BE: cancellation settlement of a CANCELLED booking (D-094, FINANCIAL_AND_GST_RULES T13). Each row is one
-- revision (1, 2, ...) of the cancellation charge the customer is held to. Append-only: triggers refuse UPDATE,
-- DELETE and TRUNCATE. Revision numbers are gapless per booking (trigger). The charge must be a CANCELLED booking's
-- and at most its total (trigger, a second guard behind the service). Retained, refund due and charge due are never
-- stored: they are derived from the D-079 ledger on every read (packages/contracts cancellationSettlement).

-- CreateTable
CREATE TABLE "CancellationSettlement" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "bookingId" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "chargePaise" BIGINT NOT NULL,
    "reason" TEXT NOT NULL,
    "setById" UUID NOT NULL,
    "setAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CancellationSettlement_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CancellationSettlement_revision_check" CHECK ("revision" >= 1),
    CONSTRAINT "CancellationSettlement_chargePaise_check" CHECK ("chargePaise" >= 0),
    CONSTRAINT "CancellationSettlement_reason_check" CHECK (btrim("reason") <> '' AND char_length("reason") BETWEEN 5 AND 500)
);

-- CreateIndex
CREATE UNIQUE INDEX "CancellationSettlement_id_organizationId_key" ON "CancellationSettlement"("id", "organizationId");
CREATE UNIQUE INDEX "CancellationSettlement_organizationId_bookingId_revision_key" ON "CancellationSettlement"("organizationId", "bookingId", "revision");

-- AddForeignKey
ALTER TABLE "CancellationSettlement" ADD CONSTRAINT "CancellationSettlement_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CancellationSettlement" ADD CONSTRAINT "CancellationSettlement_bookingId_organizationId_fkey" FOREIGN KEY ("bookingId", "organizationId") REFERENCES "Booking"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CancellationSettlement" ADD CONSTRAINT "CancellationSettlement_setById_organizationId_fkey" FOREIGN KEY ("setById", "organizationId") REFERENCES "Employee"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Append-only: UPDATE, DELETE and TRUNCATE are refused.
CREATE FUNCTION "cancellation_settlement_refuse"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'cancellation settlements are append-only (%)', TG_TABLE_NAME USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER "CancellationSettlement_append_only"
  BEFORE UPDATE OR DELETE ON "CancellationSettlement"
  FOR EACH ROW EXECUTE FUNCTION "cancellation_settlement_refuse"();

CREATE TRIGGER "CancellationSettlement_no_truncate"
  BEFORE TRUNCATE ON "CancellationSettlement"
  FOR EACH STATEMENT EXECUTE FUNCTION "cancellation_settlement_refuse"();

-- Revision numbers are 1, 2, ... per booking: the next one is the current maximum plus one.
CREATE FUNCTION "cancellation_settlement_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_max INTEGER;
  v_status TEXT;
  v_total BIGINT;
BEGIN
  SELECT b."status"::text, b."totalPaise" INTO v_status, v_total
    FROM "Booking" b
   WHERE b."id" = NEW."bookingId" AND b."organizationId" = NEW."organizationId";
  IF v_status IS DISTINCT FROM 'CANCELLED' THEN
    RAISE EXCEPTION 'a cancellation settlement needs a CANCELLED booking' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."chargePaise" > v_total THEN
    RAISE EXCEPTION 'the cancellation charge cannot exceed the booking total' USING ERRCODE = 'check_violation';
  END IF;

  SELECT COALESCE(MAX("revision"), 0) INTO v_max
    FROM "CancellationSettlement"
   WHERE "organizationId" = NEW."organizationId" AND "bookingId" = NEW."bookingId";
  IF NEW."revision" IS DISTINCT FROM v_max + 1 THEN
    RAISE EXCEPTION 'cancellation settlements are numbered 1, 2, ... per booking (next is %)', v_max + 1
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "CancellationSettlement_sequence"
  BEFORE INSERT ON "CancellationSettlement"
  FOR EACH ROW EXECUTE FUNCTION "cancellation_settlement_guard"();
