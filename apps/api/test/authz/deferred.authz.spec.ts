/**
 * ORC-004: EMPLOYEE_ACCESS §11 cases that cannot run yet because their routes do not exist.
 * They are registered as `todo` (reported, never counted as passing) and are NOT implemented.
 * Each is enabled — converted to a real test against real routes — in the task that ships the
 * module named below. Note: AC-05…AC-09 are already exercised through the access core and the
 * test-only harness routes (test/db/authz.db.spec.ts); that proves the mechanism, not the
 * future production routes, so they stay listed here.
 */
import { describe, it } from "vitest";

const DEFERRED: readonly [id: string, title: string, enabledBy: string][] = [
  // AC-09 to AC-14 and AC-25 were enabled by QUO-003 (phase4.authz.spec.ts, D-088).
  ["AC-16", "S1 GET /employees/{S2}/performance → 404", "Phase 6 analytics"],
];

describe("EMPLOYEE_ACCESS §11 — deferred until their modules exist (not implemented)", () => {
  for (const [id, title, enabledBy] of DEFERRED)
    it.todo(`${id}: ${title} — enabled by ${enabledBy}`);
});
