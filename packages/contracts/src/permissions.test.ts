import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  ACTIONS,
  MODULES,
  MODULE_ACTIONS,
  PERMISSION_KEYS,
  SCOPES,
  SENSITIVE_PERMISSIONS,
  isPermissionKey,
  isSensitivePermission,
  permissionKey,
  permissionKeySchema,
  scopeRank,
  splitPermissionKey,
  widestScope,
} from "./permissions.js";

const matrixDoc = readFileSync(
  fileURLToPath(new URL("../../../docs/RBAC_PERMISSION_MATRIX.md", import.meta.url)),
  "utf8",
);

/** Parse the "| Module | Valid actions |" table from the RBAC doc. */
function docModuleActions(): Record<string, string[]> {
  const lines = matrixDoc.split("\n");
  const start = lines.findIndex((l) => l.startsWith("| Module | Valid actions |"));
  expect(start).toBeGreaterThan(-1);
  const rows: Record<string, string[]> = {};
  for (const line of lines.slice(start + 2)) {
    if (!line.startsWith("|")) break;
    const [, mod = "", actions = ""] = line.split("|").map((c) => c.trim());
    rows[mod] = actions.split(",").map((a) => a.trim());
  }
  return rows;
}

describe("permission registry", () => {
  it("has exactly the 17 owner-listed modules and 7 actions", () => {
    expect(MODULES).toHaveLength(17);
    expect(ACTIONS).toEqual(["view", "create", "edit", "delete", "approve", "export", "assign"]);
  });

  it("matches docs/RBAC_PERMISSION_MATRIX.md exactly (doc and code cannot drift)", () => {
    const fromDoc = docModuleActions();
    expect(Object.keys(fromDoc)).toEqual([...MODULES]);
    for (const m of MODULES) expect(fromDoc[m]).toEqual([...MODULE_ACTIONS[m]]);
  });

  it("sensitive permissions match the doc and number exactly 8", () => {
    expect(SENSITIVE_PERMISSIONS).toHaveLength(8);
    const line = matrixDoc.split("\n").find((l) => l.startsWith("**Sensitive (boolean):**"));
    const fromDoc = [...(line ?? "").matchAll(/`(sensitive\.[a-z_]+)`/g)].map((m) => m[1]);
    expect(fromDoc).toEqual([...SENSITIVE_PERMISSIONS]);
  });

  it("generates unique, well-formed module.action keys for every valid pair", () => {
    const expectedCount = MODULES.reduce((n, m) => n + MODULE_ACTIONS[m].length, 0);
    expect(PERMISSION_KEYS).toHaveLength(expectedCount);
    expect(new Set(PERMISSION_KEYS).size).toBe(expectedCount);
    for (const k of PERMISSION_KEYS) expect(k).toMatch(/^[a-z]+\.[a-z]+$/);
    expect(PERMISSION_KEYS).toContain("hotels.edit");
    expect(PERMISSION_KEYS).toContain("quotations.approve");
  });

  it("every action exists for at least one module, and every module allows view", () => {
    for (const a of ACTIONS)
      expect(MODULES.some((m) => (MODULE_ACTIONS[m] as readonly string[]).includes(a))).toBe(true);
    for (const m of MODULES) expect(MODULE_ACTIONS[m]).toContain("view");
  });

  it("rejects invented, legacy or malformed identifiers", () => {
    for (const bad of [
      "pricing.view_cost", // superseded legacy key (D-023)
      "customer.read",
      "hotels.fly",
      "Hotels.view",
      "dashboard.edit", // action not valid for module
      "gst.delete",
      "hotels.view ",
      "",
      "sensitive.hotel_rates", // sensitive keys are a separate registry
      42,
      null,
    ]) {
      expect(isPermissionKey(bad)).toBe(false);
    }
    expect(permissionKeySchema.safeParse("pricing.view_cost").success).toBe(false);
    expect(permissionKeySchema.parse("finance.approve")).toBe("finance.approve");
  });

  it("builds and splits keys", () => {
    expect(permissionKey("transport", "edit")).toBe("transport.edit");
    expect(splitPermissionKey("employees.assign")).toEqual({
      module: "employees",
      action: "assign",
    });
  });

  it("distinguishes sensitive permissions", () => {
    expect(isSensitivePermission("sensitive.margins")).toBe(true);
    expect(isSensitivePermission("sensitive.everything")).toBe(false);
    expect(isSensitivePermission("finance.view")).toBe(false);
  });

  it("orders scopes own < assigned < department < all", () => {
    expect(SCOPES).toEqual(["own", "assigned", "department", "all"]);
    expect(scopeRank("own")).toBeLessThan(scopeRank("assigned"));
    expect(scopeRank("department")).toBeLessThan(scopeRank("all"));
    expect(widestScope(["assigned", "own", "department"])).toBe("department");
    expect(widestScope([])).toBeUndefined();
  });
});
