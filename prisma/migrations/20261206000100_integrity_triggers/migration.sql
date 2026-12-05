-- Hand-written (not generated): integrity rules Prisma cannot model. Not seen by the drift check.
-- EMPLOYEE_ACCESS_AND_DATA_ISOLATION.md §10. Any UPDATE or DELETE on "AuditLog" raises an error,
-- whatever application code or role attempts it. TRUNCATE is blocked as well.

CREATE OR REPLACE FUNCTION "audit_log_block_mutation"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'AuditLog is append-only (% blocked)', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER "AuditLog_no_update_delete"
  BEFORE UPDATE OR DELETE ON "AuditLog"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_block_mutation"();

CREATE TRIGGER "AuditLog_no_truncate"
  BEFORE TRUNCATE ON "AuditLog"
  FOR EACH STATEMENT EXECUTE FUNCTION "audit_log_block_mutation"();

-- The organisation owner must be a user of the SAME organisation (D-031, data isolation).
-- Enforced here instead of a composite FK, which Prisma cannot express on a primary key.
CREATE OR REPLACE FUNCTION "organization_owner_same_org"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."ownerUserId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "User" u WHERE u."id" = NEW."ownerUserId" AND u."organizationId" = NEW."id"
  ) THEN
    RAISE EXCEPTION 'Organization owner must belong to the same organization'
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "Organization_owner_same_org"
  BEFORE INSERT OR UPDATE OF "ownerUserId" ON "Organization"
  FOR EACH ROW EXECUTE FUNCTION "organization_owner_same_org"();
