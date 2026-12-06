import { CSRF_HEADER_NAME } from "@ghar/contracts";
import { describe, expect, it, vi } from "vitest";
import { createApiClient } from "@/lib/api/client";
import { createAdminApi, toQuery } from "./admin-api";

const EMP = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";
const TS = "2026-12-06T10:00:00.000Z";

function harness(body: unknown, status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  });
  const api = createAdminApi(
    createApiClient({
      baseUrl: "/api/v1",
      fetch: fetchMock as unknown as typeof fetch,
      readCsrf: () => "tok.mac",
    }),
  );
  return { api, calls };
}

const access = {
  employeeId: EMP,
  isOwner: false,
  grants: [{ module: "customers", action: "view", scope: "own" }],
  sensitive: [],
  maxDiscountBps: 0,
  templateAppliedId: null,
  permissionsVersion: 3,
  updatedAt: TS,
  updatedById: null,
};

describe("admin api", () => {
  it("builds the employee list query server-side (no client paging)", async () => {
    const { api, calls } = harness({ items: [], page: 2, pageSize: 25, total: 0 });
    await api.listEmployees({ page: 2, pageSize: 25, q: "riya", status: "ACTIVE" });
    expect(calls[0]?.url).toBe("/api/v1/employees?page=2&pageSize=25&status=ACTIVE&q=riya");
    expect(calls[0]?.init.method).toBe("GET");
  });

  it("PUT access sends the contract body with expectedPermissionsVersion and CSRF", async () => {
    const { api, calls } = harness(access);
    const out = await api.updateAccess(EMP, {
      grants: [{ module: "customers", action: "view", scope: "own" }],
      sensitive: [],
      maxDiscountBps: 0,
      expectedPermissionsVersion: 3,
      reason: "Needs customer list",
    });
    expect(out.permissionsVersion).toBe(3);
    expect(calls[0]?.url).toBe(`/api/v1/employees/${EMP}/access`);
    expect(calls[0]?.init.method).toBe("PUT");
    expect((calls[0]?.init.headers as Record<string, string>)[CSRF_HEADER_NAME]).toBe("tok.mac");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      grants: [{ module: "customers", action: "view", scope: "own" }],
      sensitive: [],
      maxDiscountBps: 0,
      expectedPermissionsVersion: 3,
      reason: "Needs customer list",
    });
  });

  it("rejects an invalid body before sending (short reason, invalid action)", async () => {
    const { api, calls } = harness(access);
    expect(() =>
      api.updateAccess(EMP, {
        grants: [],
        sensitive: [],
        maxDiscountBps: 0,
        expectedPermissionsVersion: 0,
        reason: "x",
      }),
    ).toThrow();
    expect(() =>
      api.updateAccess(EMP, {
        grants: [{ module: "dashboard", action: "edit", scope: "all" }],
        sensitive: [],
        maxDiscountBps: 0,
        expectedPermissionsVersion: 0,
        reason: "long enough",
      }),
    ).toThrow();
    expect(calls).toHaveLength(0);
  });

  it("apply-template defaults to merge mode", async () => {
    const { api, calls } = harness(access);
    await api.applyTemplate(EMP, {
      templateId: EMP,
      expectedPermissionsVersion: 1,
      reason: "Standard sales access",
    });
    expect(JSON.parse(String(calls[0]?.init.body))).toMatchObject({ mode: "merge" });
  });

  it("audit list uses cursor params", async () => {
    const { api, calls } = harness({ items: [], nextCursor: null });
    await api.listAuditEvents({ cursor: "abc", limit: 20, category: "permissions" });
    expect(calls[0]?.url).toBe("/api/v1/audit-logs?cursor=abc&limit=20&category=permissions");
  });

  it("encodes ids in paths", async () => {
    const { api, calls } = harness(access);
    await api.getAccess("../x").catch(() => undefined);
    expect(calls[0]?.url).toBe("/api/v1/employees/..%2Fx/access");
  });

  it("toQuery skips undefined", () => {
    expect(toQuery({ a: 1, b: undefined, c: "x y" })).toBe("?a=1&c=x+y");
    expect(toQuery({})).toBe("");
  });
});
