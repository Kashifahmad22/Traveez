-- FIN-002-BE: instalment schedules of a booking (D-080). A schedule is a series of revisions (1, 2, ...); each
-- revision carries 1..n instalments (label, due date, positive paise amount). Both tables are append-only:
-- triggers refuse UPDATE, DELETE and TRUNCATE. Revision numbers are gapless per booking (trigger). The
-- instalments of a revision sum to the booking total (deferred constraint triggers, checked at commit, so a
-- revision and its instalments are written in one transaction). Coverage (paid, overdue) is never stored:
-- it is derived from the D-079 ledger on every read.

-- CreateTable
CREATE TABLE "PaymentScheduleRevision" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "bookingId" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "reason" TEXT,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentScheduleRevision_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PaymentScheduleRevision_revision_check" CHECK ("revision" >= 1),
    CONSTRAINT "PaymentScheduleRevision_reason_check" CHECK (
        ("revision" = 1) = ("reason" IS NULL)
        AND ("reason" IS NULL OR btrim("reason") <> '')
    )
);

-- CreateTable
CREATE TABLE "PaymentInstalment" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "revisionId" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "dueDate" DATE NOT NULL,
    "amountPaise" BIGINT NOT NULL,

    CONSTRAINT "PaymentInstalment_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PaymentInstalment_seq_check" CHECK ("seq" >= 1),
    CONSTRAINT "PaymentInstalment_amountPaise_check" CHECK ("amountPaise" > 0),
    CONSTRAINT "PaymentInstalment_label_check" CHECK (btrim("label") <> '' AND char_length("label") <= 60)
);

-- CreateIndex
CREATE UNIQUE INDEX "PaymentScheduleRevision_id_organizationId_key" ON "PaymentScheduleRevision"("id", "organizationId");
CREATE UNIQUE INDEX "PaymentScheduleRevision_organizationId_bookingId_revision_key" ON "PaymentScheduleRevision"("organizationId", "bookingId", "revision");

CREATE UNIQUE INDEX "PaymentInstalment_id_organizationId_key" ON "PaymentInstalment"("id", "organizationId");
CREATE UNIQUE INDEX "PaymentInstalment_organizationId_revisionId_seq_key" ON "PaymentInstalment"("organizationId", "revisionId", "seq");

-- AddForeignKey
ALTER TABLE "PaymentScheduleRevision" ADD CONSTRAINT "PaymentScheduleRevision_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PaymentScheduleRevision" ADD CONSTRAINT "PaymentScheduleRevision_bookingId_organizationId_fkey" FOREIGN KEY ("bookingId", "organizationId") REFERENCES "Booking"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PaymentScheduleRevision" ADD CONSTRAINT "PaymentScheduleRevision_createdById_organizationId_fkey" FOREIGN KEY ("createdById", "organizationId") REFERENCES "Employee"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PaymentInstalment" ADD CONSTRAINT "PaymentInstalment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PaymentInstalment" ADD CONSTRAINT "PaymentInstalment_revisionId_organizationId_fkey" FOREIGN KEY ("revisionId", "organizationId") REFERENCES "PaymentScheduleRevision"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Append-only: UPDATE, DELETE and TRUNCATE are refused on both tables.
CREATE FUNCTION "payment_schedule_refuse"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'payment schedules are append-only (%)', TG_TABLE_NAME USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER "PaymentScheduleRevision_append_only"
  BEFORE UPDATE OR DELETE ON "PaymentScheduleRevision"
  FOR EACH ROW EXECUTE FUNCTION "payment_schedule_refuse"();

CREATE TRIGGER "PaymentInstalment_append_only"
  BEFORE UPDATE OR DELETE ON "PaymentInstalment"
  FOR EACH ROW EXECUTE FUNCTION "payment_schedule_refuse"();

CREATE TRIGGER "PaymentScheduleRevision_no_truncate"
  BEFORE TRUNCATE ON "PaymentScheduleRevision"
  FOR EACH STATEMENT EXECUTE FUNCTION "payment_schedule_refuse"();

CREATE TRIGGER "PaymentInstalment_no_truncate"
  BEFORE TRUNCATE ON "PaymentInstalment"
  FOR EACH STATEMENT EXECUTE FUNCTION "payment_schedule_refuse"();

-- Revision numbers are 1, 2, ... per booking: a new revision is the current maximum plus one. Two concurrent
-- inserts for one booking cannot both win (the unique key), and the service also takes the booking lock.
CREATE FUNCTION "payment_schedule_revision_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_max INTEGER;
BEGIN
  SELECT COALESCE(MAX("revision"), 0) INTO v_max
    FROM "PaymentScheduleRevision"
   WHERE "organizationId" = NEW."organizationId" AND "bookingId" = NEW."bookingId";
  IF NEW."revision" IS DISTINCT FROM v_max + 1 THEN
    RAISE EXCEPTION 'schedule revisions are numbered 1, 2, ... per booking (next is %)', v_max + 1
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "PaymentScheduleRevision_sequence"
  BEFORE INSERT ON "PaymentScheduleRevision"
  FOR EACH ROW EXECUTE FUNCTION "payment_schedule_revision_guard"();

-- The instalments of a revision are at least one and sum to the booking total. Deferred: checked at commit,
-- after every instalment of the transaction is in place. Fires on each revision and each instalment insert.
CREATE FUNCTION "payment_schedule_sum_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_revision UUID;
  v_organization UUID;
  v_total BIGINT;
  v_sum NUMERIC;
  v_count BIGINT;
BEGIN
  IF TG_TABLE_NAME = 'PaymentScheduleRevision' THEN
    v_revision := NEW."id";
  ELSE
    v_revision := NEW."revisionId";
  END IF;

  SELECT r."organizationId", b."totalPaise" INTO v_organization, v_total
    FROM "PaymentScheduleRevision" r
    JOIN "Booking" b ON b."id" = r."bookingId" AND b."organizationId" = r."organizationId"
   WHERE r."id" = v_revision;

  SELECT COALESCE(SUM("amountPaise"), 0), COUNT(*) INTO v_sum, v_count
    FROM "PaymentInstalment" WHERE "revisionId" = v_revision;

  IF v_count = 0 OR v_sum <> v_total THEN
    RAISE EXCEPTION 'the instalments of a schedule revision must sum to the booking total (revision %)', v_revision
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "PaymentScheduleRevision_sum_guard"
  AFTER INSERT ON "PaymentScheduleRevision"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "payment_schedule_sum_guard"();

CREATE CONSTRAINT TRIGGER "PaymentInstalment_sum_guard"
  AFTER INSERT ON "PaymentInstalment"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "payment_schedule_sum_guard"();
