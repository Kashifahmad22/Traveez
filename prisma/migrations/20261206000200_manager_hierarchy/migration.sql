-- Hand-written (not generated): manager hierarchy must be acyclic (BE-005 hardening).
-- Rejects self-management and indirect cycles (A→B→…→A) on INSERT or UPDATE of "managerId".
-- A per-organisation advisory lock serialises hierarchy changes, so two concurrent updates
-- (A→B and B→A) cannot both pass the check. The failing statement raises, and the whole
-- transaction rolls back, leaving the existing hierarchy unchanged.

CREATE OR REPLACE FUNCTION "employee_manager_no_cycle"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  cycle boolean;
BEGIN
  IF NEW."managerId" IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW."managerId" = NEW."id" THEN
    RAISE EXCEPTION 'Manager hierarchy cycle: an employee cannot manage themselves'
      USING ERRCODE = 'check_violation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('ghar:manager-hierarchy:' || NEW."organizationId"::text));
  -- Walk upwards from the proposed manager; reaching NEW.id means a cycle.
  WITH RECURSIVE chain(id, depth) AS (
    SELECT e."managerId", 1 FROM "Employee" e WHERE e."id" = NEW."managerId"
    UNION ALL
    SELECT e."managerId", c.depth + 1
      FROM "Employee" e JOIN chain c ON e."id" = c.id
     WHERE c.id IS NOT NULL AND c.depth < 10000
  )
  SELECT EXISTS (SELECT 1 FROM chain WHERE id = NEW."id") INTO cycle;
  IF cycle THEN
    RAISE EXCEPTION 'Manager hierarchy cycle: % would become their own indirect manager', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "Employee_manager_no_cycle"
  BEFORE INSERT OR UPDATE OF "managerId" ON "Employee"
  FOR EACH ROW EXECUTE FUNCTION "employee_manager_no_cycle"();
