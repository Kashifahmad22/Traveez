-- FIN-003-BE (D-082): automatic payment reminder tasks. Hand-written: the enum value, the altered CHECK
-- constraints and the guard function are not produced by `prisma migrate diff` alone.
--
-- - Task gains type PAYMENT_REMINDER (created and closed by the server only), an optional booking link
--   (composite FK with organizationId) and a nullable creator (system tasks have none).
-- - PaymentReminder records one reminder per instalment (seq + due date) and kind, ever. Append-only.
-- - PaymentReminderSettings holds each organisation's offsets (before/after the due date, null = off).

-- ---- Task type -----------------------------------------------------------------------------------

-- The new value is referenced only as text in the constraints below (no unsafe use inside this transaction).
ALTER TYPE "TaskType" ADD VALUE 'PAYMENT_REMINDER';

-- ---- Task columns --------------------------------------------------------------------------------

ALTER TABLE "Task" ADD COLUMN "bookingId" UUID;
ALTER TABLE "Task" ALTER COLUMN "createdById" DROP NOT NULL;

ALTER TABLE "Task" ADD CONSTRAINT "Task_bookingId_organizationId_fkey"
  FOREIGN KEY ("bookingId", "organizationId") REFERENCES "Booking"("id", "organizationId")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "Task_organizationId_bookingId_idx" ON "Task"("organizationId", "bookingId");

-- ---- Task rules per type (replace the CRM-5 rules that assumed FOLLOW_UP and GENERAL only) ------

-- Reminders need a booking and a customer, are never private and have no creator; other types have a
-- creator and no booking.
ALTER TABLE "Task" ADD CONSTRAINT "Task_booking_link_by_type"
  CHECK (
    ("type"::text = 'PAYMENT_REMINDER' AND "bookingId" IS NOT NULL AND "customerId" IS NOT NULL
       AND "isPrivate" = false AND "createdById" IS NULL)
    OR ("type"::text <> 'PAYMENT_REMINDER' AND "bookingId" IS NULL AND "createdById" IS NOT NULL)
  );

-- Only a follow-up needs an outcome when it is done (a reminder may be completed without one).
ALTER TABLE "Task" DROP CONSTRAINT "Task_follow_up_done_has_outcome";
ALTER TABLE "Task" ADD CONSTRAINT "Task_follow_up_done_has_outcome"
  CHECK ("type" <> 'FOLLOW_UP' OR "status" <> 'DONE' OR "outcome" IS NOT NULL);

-- A system cancellation (reminder closed by the server) has no cancelling employee; every other
-- cancellation has one. The reason and the time always come together.
ALTER TABLE "Task" DROP CONSTRAINT "Task_cancellation_fields_together";
ALTER TABLE "Task" ADD CONSTRAINT "Task_cancellation_fields_together"
  CHECK (
    ("cancelledAt" IS NULL) = ("cancelReason" IS NULL)
    AND ("cancelledById" IS NULL OR "cancelledAt" IS NOT NULL)
    AND ("cancelledAt" IS NULL OR "cancelledById" IS NOT NULL OR "type"::text = 'PAYMENT_REMINDER')
    AND ("cancelledAt" IS NOT NULL OR "cancelledById" IS NULL)
  );

-- Lifecycle guard: the booking link joins the fields that never change.
CREATE OR REPLACE FUNCTION "task_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'tasks cannot be deleted; cancel the task instead (task %)', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'OPEN' THEN
      RAISE EXCEPTION 'a task starts OPEN (task %)', NEW."id" USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD."status" <> 'OPEN' THEN
    RAISE EXCEPTION 'a % task is final and cannot change (task %)', OLD."status", OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id"
     OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
     OR NEW."type" IS DISTINCT FROM OLD."type"
     OR NEW."customerId" IS DISTINCT FROM OLD."customerId"
     OR NEW."enquiryId" IS DISTINCT FROM OLD."enquiryId"
     OR NEW."bookingId" IS DISTINCT FROM OLD."bookingId"
     OR NEW."createdById" IS DISTINCT FROM OLD."createdById"
     OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'a task link, type and creator never change (task %)', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

-- ---- PaymentReminder -----------------------------------------------------------------------------

CREATE TYPE "PaymentReminderKind" AS ENUM ('BEFORE_DUE', 'AFTER_DUE');

-- One reminder per instalment (seq + due date) and kind, ever; its task may be closed later.
CREATE TABLE "PaymentReminder" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "bookingId" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "dueDate" DATE NOT NULL,
    "kind" "PaymentReminderKind" NOT NULL,
    "taskId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentReminder_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PaymentReminder_id_organizationId_key" ON "PaymentReminder"("id", "organizationId");
CREATE UNIQUE INDEX "PaymentReminder_organizationId_bookingId_seq_dueDate_kind_key"
  ON "PaymentReminder"("organizationId", "bookingId", "seq", "dueDate", "kind");
CREATE UNIQUE INDEX "PaymentReminder_taskId_organizationId_key" ON "PaymentReminder"("taskId", "organizationId");
CREATE INDEX "PaymentReminder_organizationId_bookingId_idx" ON "PaymentReminder"("organizationId", "bookingId");

ALTER TABLE "PaymentReminder" ADD CONSTRAINT "PaymentReminder_seq_positive" CHECK ("seq" >= 1);

ALTER TABLE "PaymentReminder" ADD CONSTRAINT "PaymentReminder_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PaymentReminder" ADD CONSTRAINT "PaymentReminder_bookingId_organizationId_fkey"
  FOREIGN KEY ("bookingId", "organizationId") REFERENCES "Booking"("id", "organizationId")
  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PaymentReminder" ADD CONSTRAINT "PaymentReminder_taskId_organizationId_fkey"
  FOREIGN KEY ("taskId", "organizationId") REFERENCES "Task"("id", "organizationId")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- The task of a reminder is a PAYMENT_REMINDER of the same booking (the composite key cannot say it).
CREATE FUNCTION "payment_reminder_task_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  t RECORD;
BEGIN
  SELECT "type", "bookingId" INTO t FROM "Task"
   WHERE "id" = NEW."taskId" AND "organizationId" = NEW."organizationId";
  IF NOT FOUND OR t."type"::text <> 'PAYMENT_REMINDER' OR t."bookingId" IS DISTINCT FROM NEW."bookingId" THEN
    RAISE EXCEPTION 'a payment reminder names its own payment reminder task of the same booking'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "PaymentReminder_task_guard"
  BEFORE INSERT ON "PaymentReminder"
  FOR EACH ROW EXECUTE FUNCTION "payment_reminder_task_guard"();

-- Append-only: UPDATE, DELETE and TRUNCATE are refused whatever code or role tries.
CREATE FUNCTION "payment_reminder_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'payment reminders are append-only' USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER "PaymentReminder_append_only"
  BEFORE UPDATE OR DELETE ON "PaymentReminder"
  FOR EACH ROW EXECUTE FUNCTION "payment_reminder_append_only"();

CREATE TRIGGER "PaymentReminder_no_truncate"
  BEFORE TRUNCATE ON "PaymentReminder"
  FOR EACH STATEMENT EXECUTE FUNCTION "payment_reminder_append_only"();

-- ---- Settings ------------------------------------------------------------------------------------

-- One row per organisation, created by the first save (defaults 3 days before, 1 day after, version 0).
CREATE TABLE "PaymentReminderSettings" (
    "organizationId" UUID NOT NULL,
    "daysBefore" INTEGER,
    "daysAfter" INTEGER,
    "version" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "PaymentReminderSettings_pkey" PRIMARY KEY ("organizationId")
);

ALTER TABLE "PaymentReminderSettings" ADD CONSTRAINT "PaymentReminderSettings_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PaymentReminderSettings" ADD CONSTRAINT "PaymentReminderSettings_daysBefore_range"
  CHECK ("daysBefore" IS NULL OR "daysBefore" BETWEEN 0 AND 30);
ALTER TABLE "PaymentReminderSettings" ADD CONSTRAINT "PaymentReminderSettings_daysAfter_range"
  CHECK ("daysAfter" IS NULL OR "daysAfter" BETWEEN 1 AND 30);
ALTER TABLE "PaymentReminderSettings" ADD CONSTRAINT "PaymentReminderSettings_version_positive"
  CHECK ("version" >= 0);
