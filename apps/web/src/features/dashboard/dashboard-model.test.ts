import { SCOPES } from "@ghar/contracts";
import { describe, expect, it } from "vitest";
import { formatCount, SCOPE_LABELS, scopeLabel } from "./dashboard-model";

describe("dashboard model", () => {
  it("labels every scope the contract allows", () => {
    for (const scope of SCOPES) {
      expect(scopeLabel(scope)).toBe(SCOPE_LABELS[scope]);
      expect(scopeLabel(scope).length).toBeGreaterThan(0);
    }
    expect(new Set(Object.values(SCOPE_LABELS)).size).toBe(SCOPES.length);
  });

  it("formats counts with Indian grouping and keeps zero as 0", () => {
    expect(formatCount(0)).toBe("0");
    expect(formatCount(12)).toBe("12");
    expect(formatCount(1234)).toBe("1,234");
    expect(formatCount(1234567)).toBe("12,34,567");
  });
});
