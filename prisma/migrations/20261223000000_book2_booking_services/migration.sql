-- BOOK-002-BE: supplier confirmations for bookings (D-090). A booking service is one arrangement ops must
-- confirm with a supplier (hotel, vehicle, activity, flight or other). Conversion creates one PENDING
-- QUOTATION service per accepted line except SERVICE_FEE; this migration does the same once for bookings
-- converted before BOOK-002 (BACKFILL block). Services are never deleted (CANCELLED instead); every
-- creation and status move is an append-only BookingServiceEvent.

-- CreateEnum
CREATE TYPE "BookingServiceSource" AS ENUM ('QUOTATION', 'MANUAL');
CREATE TYPE "BookingServiceCategory" AS ENUM ('HOTEL', 'TRANSPORT', 'ACTIVITY', 'FLIGHT', 'OTHER');
CREATE TYPE "BookingServiceStatus" AS ENUM ('PENDING', 'REQUESTED', 'CONFIRMED', 'WAITLISTED', 'FAILED', 'CANCELLED');

-- CreateTable
CREATE TABLE "BookingService" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "bookingId" UUID NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "source" "BookingServiceSource" NOT NULL,
    "category" "BookingServiceCategory" NOT NULL,
    "description" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "status" "BookingServiceStatus" NOT NULL DEFAULT 'PENDING',
    "confirmationRef" TEXT,
    "supplierId" UUID,
    "serviceStart" DATE,
    "serviceEnd" DATE,
    "notes" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "BookingService_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "BookingService_lineNo_check" CHECK ("lineNo" >= 1),
    CONSTRAINT "BookingService_quantity_check" CHECK ("quantity" BETWEEN 1 AND 999),
    CONSTRAINT "BookingService_description_check" CHECK (char_length(btrim("description")) > 0),
    CONSTRAINT "BookingService_version_check" CHECK ("version" >= 1),
    CONSTRAINT "BookingService_dates_check" CHECK ("serviceStart" IS NULL OR "serviceEnd" IS NULL OR "serviceEnd" >= "serviceStart"),
    CONSTRAINT "BookingService_confirmation_check" CHECK ("status" <> 'CONFIRMED' OR "confirmationRef" IS NOT NULL)
);

-- CreateTable
CREATE TABLE "BookingServiceEvent" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "serviceId" UUID NOT NULL,
    "fromStatus" "BookingServiceStatus",
    "toStatus" "BookingServiceStatus" NOT NULL,
    "confirmationRef" TEXT,
    "reason" TEXT,
    "actorId" UUID NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BookingServiceEvent_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "BookingServiceEvent_kind_check" CHECK (
        ("fromStatus" IS NULL AND "toStatus" = 'PENDING')
        OR ("fromStatus" IS NOT NULL AND "fromStatus" <> "toStatus")
    )
);

-- CreateIndex
CREATE UNIQUE INDEX "BookingService_id_organizationId_key" ON "BookingService"("id", "organizationId");
CREATE UNIQUE INDEX "BookingService_bookingId_lineNo_key" ON "BookingService"("bookingId", "lineNo");
CREATE INDEX "BookingService_organizationId_bookingId_idx" ON "BookingService"("organizationId", "bookingId");
CREATE INDEX "BookingService_organizationId_supplierId_idx" ON "BookingService"("organizationId", "supplierId");
CREATE UNIQUE INDEX "BookingServiceEvent_id_organizationId_key" ON "BookingServiceEvent"("id", "organizationId");
CREATE INDEX "BookingServiceEvent_organizationId_serviceId_at_idx" ON "BookingServiceEvent"("organizationId", "serviceId", "at");

-- AddForeignKey
ALTER TABLE "BookingService" ADD CONSTRAINT "BookingService_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BookingService" ADD CONSTRAINT "BookingService_bookingId_organizationId_fkey" FOREIGN KEY ("bookingId", "organizationId") REFERENCES "Booking"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BookingService" ADD CONSTRAINT "BookingService_supplierId_organizationId_fkey" FOREIGN KEY ("supplierId", "organizationId") REFERENCES "Supplier"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "BookingServiceEvent" ADD CONSTRAINT "BookingServiceEvent_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BookingServiceEvent" ADD CONSTRAINT "BookingServiceEvent_serviceId_organizationId_fkey" FOREIGN KEY ("serviceId", "organizationId") REFERENCES "BookingService"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BookingServiceEvent" ADD CONSTRAINT "BookingServiceEvent_actorId_organizationId_fkey" FOREIGN KEY ("actorId", "organizationId") REFERENCES "Employee"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Service guard: no DELETE, the identity and the request fields never change, a service is created PENDING,
-- and status moves only along BOOKING_SERVICE_TRANSITIONS (the application checks the same rules first).
CREATE FUNCTION "booking_service_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'booking services cannot be deleted' USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."status" IS DISTINCT FROM 'PENDING' OR NEW."confirmationRef" IS NOT NULL THEN
      RAISE EXCEPTION 'a booking service starts PENDING without a confirmation' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW."id" IS DISTINCT FROM OLD."id"
     OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
     OR NEW."bookingId" IS DISTINCT FROM OLD."bookingId"
     OR NEW."lineNo" IS DISTINCT FROM OLD."lineNo"
     OR NEW."source" IS DISTINCT FROM OLD."source"
     OR NEW."category" IS DISTINCT FROM OLD."category"
     OR NEW."description" IS DISTINCT FROM OLD."description"
     OR NEW."quantity" IS DISTINCT FROM OLD."quantity"
     OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'a booking service identity and its request never change (service %)', OLD."id" USING ERRCODE = 'check_violation';
  END IF;

  IF NEW."status" IS DISTINCT FROM OLD."status" AND NOT (
       (OLD."status" = 'PENDING' AND NEW."status" IN ('REQUESTED', 'CANCELLED'))
    OR (OLD."status" = 'REQUESTED' AND NEW."status" IN ('CONFIRMED', 'WAITLISTED', 'FAILED', 'CANCELLED'))
    OR (OLD."status" = 'WAITLISTED' AND NEW."status" IN ('CONFIRMED', 'FAILED', 'CANCELLED'))
    OR (OLD."status" = 'FAILED' AND NEW."status" IN ('REQUESTED', 'CANCELLED'))
    OR (OLD."status" = 'CONFIRMED' AND NEW."status" = 'CANCELLED')
  ) THEN
    RAISE EXCEPTION 'booking service % cannot move from % to %', OLD."id", OLD."status", NEW."status" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "BookingService_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "BookingService"
  FOR EACH ROW EXECUTE FUNCTION "booking_service_guard"();

-- Service history: append-only (UPDATE, DELETE and TRUNCATE are refused).
CREATE FUNCTION "booking_service_event_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'booking service history is append-only' USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER "BookingServiceEvent_no_update_delete"
  BEFORE UPDATE OR DELETE ON "BookingServiceEvent"
  FOR EACH ROW EXECUTE FUNCTION "booking_service_event_guard"();

CREATE TRIGGER "BookingServiceEvent_no_truncate"
  BEFORE TRUNCATE ON "BookingServiceEvent"
  FOR EACH STATEMENT EXECUTE FUNCTION "booking_service_event_guard"();

-- BACKFILL BEGIN (bookings converted before BOOK-002: one PENDING service per accepted supplier line; lineNo =
-- sortOrder + 1, as at conversion)
INSERT INTO "BookingService" ("id", "organizationId", "bookingId", "lineNo", "source", "category", "description", "quantity", "status", "version", "createdAt", "updatedAt")
SELECT gen_random_uuid(), b."organizationId", b."id", l."sortOrder" + 1, 'QUOTATION', l."category"::text::"BookingServiceCategory", l."description", l."quantity", 'PENDING', 1, b."createdAt", b."createdAt"
  FROM "Booking" b
  JOIN "QuotationLine" l ON l."versionId" = b."quotationVersionId" AND l."organizationId" = b."organizationId"
 WHERE l."category" IN ('HOTEL', 'TRANSPORT', 'ACTIVITY', 'FLIGHT', 'OTHER');

INSERT INTO "BookingServiceEvent" ("id", "organizationId", "serviceId", "fromStatus", "toStatus", "confirmationRef", "reason", "actorId", "at")
SELECT gen_random_uuid(), s."organizationId", s."id", NULL, 'PENDING', NULL, NULL, b."createdById", b."createdAt"
  FROM "BookingService" s
  JOIN "Booking" b ON b."id" = s."bookingId" AND b."organizationId" = s."organizationId"
 WHERE s."source" = 'QUOTATION'
   AND NOT EXISTS (SELECT 1 FROM "BookingServiceEvent" e WHERE e."serviceId" = s."id");
-- BACKFILL END
