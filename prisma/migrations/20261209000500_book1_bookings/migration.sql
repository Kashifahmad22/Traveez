-- BOOK-001-BE: booking conversion (D-078). A booking records the customer's acceptance of one APPROVED
-- quotation version and freezes its customer view, grand total, dates and traveller counts. Nothing here
-- changes an existing quotation row. Triggers: no DELETE, immutable snapshot columns, status moves only
-- along BOOKING_TRANSITIONS; BookingEvent is append-only.

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN "lastBookingSeq" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Organization" ADD CONSTRAINT "Organization_lastBookingSeq_check" CHECK ("lastBookingSeq" >= 0);

-- CreateEnum
CREATE TYPE "BookingStatus" AS ENUM ('PENDING_CONFIRMATION', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');
CREATE TYPE "BookingAcceptanceChannel" AS ENUM ('WHATSAPP', 'PHONE_CALL', 'EMAIL', 'IN_PERSON', 'OTHER');
CREATE TYPE "BookingEventKind" AS ENUM ('CREATED', 'STATUS_CHANGED', 'DETAILS_UPDATED');

-- CreateTable
CREATE TABLE "Booking" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "status" "BookingStatus" NOT NULL DEFAULT 'PENDING_CONFIRMATION',
    "customerId" UUID NOT NULL,
    "enquiryId" UUID NOT NULL,
    "quotationId" UUID NOT NULL,
    "quotationVersionId" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "createdById" UUID NOT NULL,
    "departmentId" UUID,
    "travelStart" DATE,
    "travelEnd" DATE,
    "adults" INTEGER NOT NULL,
    "children" INTEGER NOT NULL,
    "infants" INTEGER NOT NULL,
    "totalPaise" BIGINT NOT NULL,
    "acceptedView" JSONB NOT NULL,
    "acceptedAt" TIMESTAMPTZ(3) NOT NULL,
    "acceptanceChannel" "BookingAcceptanceChannel" NOT NULL,
    "acceptanceNote" TEXT,
    "acceptanceRecordedById" UUID NOT NULL,
    "acceptanceRecordedAt" TIMESTAMPTZ(3) NOT NULL,
    "arrivalDetails" TEXT,
    "departureDetails" TEXT,
    "operationalNotes" TEXT,
    "cancellationReason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Booking_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Booking_number_format_check" CHECK ("number" ~ '^B-[0-9]{4}-[0-9]{4,}$'),
    CONSTRAINT "Booking_travellers_check" CHECK ("adults" >= 0 AND "children" >= 0 AND "infants" >= 0),
    CONSTRAINT "Booking_totalPaise_check" CHECK ("totalPaise" >= 0),
    CONSTRAINT "Booking_travel_dates_check" CHECK ("travelStart" IS NULL OR "travelEnd" IS NULL OR "travelEnd" >= "travelStart"),
    CONSTRAINT "Booking_acceptedView_check" CHECK (jsonb_typeof("acceptedView") = 'object'),
    CONSTRAINT "Booking_version_check" CHECK ("version" >= 1),
    CONSTRAINT "Booking_cancellation_check" CHECK (("status" = 'CANCELLED') = ("cancellationReason" IS NOT NULL))
);

-- CreateTable
CREATE TABLE "BookingEvent" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "bookingId" UUID NOT NULL,
    "kind" "BookingEventKind" NOT NULL,
    "fromStatus" "BookingStatus",
    "toStatus" "BookingStatus",
    "reason" TEXT,
    "changedFields" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "actorId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BookingEvent_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "BookingEvent_kind_check" CHECK (
        ("kind" = 'CREATED' AND "fromStatus" IS NULL AND "toStatus" = 'PENDING_CONFIRMATION')
        OR ("kind" = 'STATUS_CHANGED' AND "fromStatus" IS NOT NULL AND "toStatus" IS NOT NULL AND "fromStatus" <> "toStatus")
        OR ("kind" = 'DETAILS_UPDATED' AND "fromStatus" IS NULL AND "toStatus" IS NULL AND cardinality("changedFields") > 0)
    )
);

-- CreateIndex
CREATE UNIQUE INDEX "Booking_id_organizationId_key" ON "Booking"("id", "organizationId");
CREATE UNIQUE INDEX "Booking_organizationId_number_key" ON "Booking"("organizationId", "number");
CREATE UNIQUE INDEX "Booking_quotationVersionId_key" ON "Booking"("quotationVersionId");
-- One live (non-cancelled) booking per quotation. Partial, so not expressible in the Prisma schema.
CREATE UNIQUE INDEX "Booking_quotationId_live_key" ON "Booking"("quotationId") WHERE "status" <> 'CANCELLED';
CREATE INDEX "Booking_organizationId_ownerId_createdAt_idx" ON "Booking"("organizationId", "ownerId", "createdAt" DESC);
CREATE INDEX "Booking_organizationId_createdById_idx" ON "Booking"("organizationId", "createdById");
CREATE INDEX "Booking_organizationId_enquiryId_idx" ON "Booking"("organizationId", "enquiryId");
CREATE INDEX "Booking_organizationId_status_createdAt_idx" ON "Booking"("organizationId", "status", "createdAt");
CREATE INDEX "Booking_quotationId_idx" ON "Booking"("quotationId");

-- CreateIndex
CREATE UNIQUE INDEX "BookingEvent_id_organizationId_key" ON "BookingEvent"("id", "organizationId");
CREATE INDEX "BookingEvent_organizationId_bookingId_createdAt_idx" ON "BookingEvent"("organizationId", "bookingId", "createdAt");

-- AddForeignKey
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_customerId_organizationId_fkey" FOREIGN KEY ("customerId", "organizationId") REFERENCES "Customer"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_enquiryId_organizationId_fkey" FOREIGN KEY ("enquiryId", "organizationId") REFERENCES "Enquiry"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_quotationId_organizationId_fkey" FOREIGN KEY ("quotationId", "organizationId") REFERENCES "Quotation"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_quotationVersionId_organizationId_fkey" FOREIGN KEY ("quotationVersionId", "organizationId") REFERENCES "QuotationVersion"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_ownerId_organizationId_fkey" FOREIGN KEY ("ownerId", "organizationId") REFERENCES "Employee"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_createdById_organizationId_fkey" FOREIGN KEY ("createdById", "organizationId") REFERENCES "Employee"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_acceptanceRecordedById_organizationId_fkey" FOREIGN KEY ("acceptanceRecordedById", "organizationId") REFERENCES "Employee"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_departmentId_organizationId_fkey" FOREIGN KEY ("departmentId", "organizationId") REFERENCES "Department"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "BookingEvent" ADD CONSTRAINT "BookingEvent_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BookingEvent" ADD CONSTRAINT "BookingEvent_bookingId_organizationId_fkey" FOREIGN KEY ("bookingId", "organizationId") REFERENCES "Booking"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BookingEvent" ADD CONSTRAINT "BookingEvent_actorId_organizationId_fkey" FOREIGN KEY ("actorId", "organizationId") REFERENCES "Employee"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Booking guard: insert rules (version approved and of the quotation; quotation, enquiry and customer
-- agree), no DELETE, snapshot columns immutable, status moves only along BOOKING_TRANSITIONS.
CREATE FUNCTION "booking_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_state "QuotationState";
  v_version_quotation UUID;
  v_quote_enquiry UUID;
  v_quote_customer UUID;
  v_enquiry_customer UUID;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'bookings cannot be deleted' USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    SELECT "state", "quotationId" INTO v_state, v_version_quotation FROM "QuotationVersion"
     WHERE "id" = NEW."quotationVersionId" AND "organizationId" = NEW."organizationId";
    IF v_state IS DISTINCT FROM 'APPROVED' OR v_version_quotation IS DISTINCT FROM NEW."quotationId" THEN
      RAISE EXCEPTION 'a booking converts the APPROVED version of its own quotation' USING ERRCODE = 'check_violation';
    END IF;
    SELECT "enquiryId", "customerId" INTO v_quote_enquiry, v_quote_customer FROM "Quotation"
     WHERE "id" = NEW."quotationId" AND "organizationId" = NEW."organizationId";
    SELECT "customerId" INTO v_enquiry_customer FROM "Enquiry"
     WHERE "id" = NEW."enquiryId" AND "organizationId" = NEW."organizationId";
    IF v_quote_enquiry IS DISTINCT FROM NEW."enquiryId"
       OR v_quote_customer IS DISTINCT FROM NEW."customerId"
       OR v_enquiry_customer IS DISTINCT FROM NEW."customerId" THEN
      RAISE EXCEPTION 'booking enquiry, quotation and customer do not match' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW."id" IS DISTINCT FROM OLD."id"
     OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
     OR NEW."number" IS DISTINCT FROM OLD."number"
     OR NEW."customerId" IS DISTINCT FROM OLD."customerId"
     OR NEW."enquiryId" IS DISTINCT FROM OLD."enquiryId"
     OR NEW."quotationId" IS DISTINCT FROM OLD."quotationId"
     OR NEW."quotationVersionId" IS DISTINCT FROM OLD."quotationVersionId"
     OR NEW."ownerId" IS DISTINCT FROM OLD."ownerId"
     OR NEW."createdById" IS DISTINCT FROM OLD."createdById"
     OR NEW."departmentId" IS DISTINCT FROM OLD."departmentId"
     OR NEW."travelStart" IS DISTINCT FROM OLD."travelStart"
     OR NEW."travelEnd" IS DISTINCT FROM OLD."travelEnd"
     OR NEW."adults" IS DISTINCT FROM OLD."adults"
     OR NEW."children" IS DISTINCT FROM OLD."children"
     OR NEW."infants" IS DISTINCT FROM OLD."infants"
     OR NEW."totalPaise" IS DISTINCT FROM OLD."totalPaise"
     OR NEW."acceptedView" IS DISTINCT FROM OLD."acceptedView"
     OR NEW."acceptedAt" IS DISTINCT FROM OLD."acceptedAt"
     OR NEW."acceptanceChannel" IS DISTINCT FROM OLD."acceptanceChannel"
     OR NEW."acceptanceNote" IS DISTINCT FROM OLD."acceptanceNote"
     OR NEW."acceptanceRecordedById" IS DISTINCT FROM OLD."acceptanceRecordedById"
     OR NEW."acceptanceRecordedAt" IS DISTINCT FROM OLD."acceptanceRecordedAt"
     OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'a booking snapshot and its references never change (booking %)', OLD."id" USING ERRCODE = 'check_violation';
  END IF;

  IF NEW."status" IS DISTINCT FROM OLD."status" AND NOT (
       (OLD."status" = 'PENDING_CONFIRMATION' AND NEW."status" IN ('CONFIRMED', 'CANCELLED'))
    OR (OLD."status" = 'CONFIRMED' AND NEW."status" IN ('IN_PROGRESS', 'CANCELLED'))
    OR (OLD."status" = 'IN_PROGRESS' AND NEW."status" IN ('COMPLETED', 'CANCELLED'))
  ) THEN
    RAISE EXCEPTION 'booking % cannot move from % to %', OLD."id", OLD."status", NEW."status" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "Booking_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "Booking"
  FOR EACH ROW EXECUTE FUNCTION "booking_guard"();

-- Booking history: append-only.
CREATE FUNCTION "booking_event_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'booking history is append-only' USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER "BookingEvent_guard"
  BEFORE UPDATE OR DELETE ON "BookingEvent"
  FOR EACH ROW EXECUTE FUNCTION "booking_event_guard"();
