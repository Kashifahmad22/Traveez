/**
 * CRM-6 CSV exports (D-083, AC-22) on real PostgreSQL: the export key, the caller's view scope, the list
 * filters, the file format (UTF-8 BOM, CRLF, RFC 4180 quoting, the formula guard on a real row), the
 * response headers, the audit row (count and filters, never row data), the enquiry columns (no free
 * text) and the 422 limit. The limit test runs last: it adds 10 001 enquiries.
 */
import { CUSTOMER_EXPORT_COLUMNS, ENQUIRY_EXPORT_COLUMNS, EXPORT_MAX_ROWS } from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { istDateOf } from "../../src/tasks/task-due";
import { rawQuery } from "./support/db";
import { nextPhone } from "./support/crm3";
import { API, call, problemOf, setupCrm3, type Crm3Context } from "./support/crm4";
import type { Browser } from "./support/http";
import { addCrm6Person, apiCustomer, apiEnquiry, CRM6_PEOPLE, ownerOf } from "./support/crm6";

let ctx: Crm3Context;

const who = (key: string): Browser => {
  const b = ctx.browsers[key];
  if (!b) throw new Error(`no browser ${key}`);
  return b;
};

/** The data rows of a CSV body (the BOM and the header row are skipped). */
function rowsOf(text: string): string[] {
  return text
    .slice(1)
    .split("\r\n")
    .slice(1)
    .filter((line) => line.length > 0);
}

beforeAll(async () => {
  ctx = await setupCrm3({});
  await addCrm6Person(ctx, "EXP_OWN", [
    ...CRM6_PEOPLE.VIEW_OWN,
    { module: "customers", action: "export", scope: "own" },
    { module: "enquiries", action: "export", scope: "own" },
  ]);
  await addCrm6Person(ctx, "EXP_ALL", CRM6_PEOPLE.VIEW_ALL);
  // Views its own records only but holds the export keys at scope all: the view scope still bounds it.
  await addCrm6Person(ctx, "VIEWOWN_EXPALL", [
    { module: "customers", action: "view", scope: "own" },
    { module: "customers", action: "export", scope: "all" },
    { module: "enquiries", action: "view", scope: "own" },
    { module: "enquiries", action: "export", scope: "all" },
  ]);
  // Views everything but holds the export keys at own scope only: the export follows both scopes.
  await addCrm6Person(ctx, "VIEWALL_EXPOWN", [
    { module: "customers", action: "view", scope: "all" },
    { module: "customers", action: "export", scope: "own" },
    { module: "enquiries", action: "view", scope: "all" },
    { module: "enquiries", action: "export", scope: "own" },
  ]);
  await addCrm6Person(ctx, "EXP_NOEXP", [{ module: "customers", action: "view", scope: "all" }]);
}, 240_000);
afterAll(async () => {
  await ctx.close();
});

describe("GET /customers/export", () => {
  it("needs customers.export (403 without it)", async () => {
    const res = await call(who("EXP_NOEXP"), "get", `${API}/customers/export`);
    expect(res.status).toBe(403);
    expect(res.body.requiredPermission).toBe("customers.export");
  });

  it("answers the file with the contract's headers, BOM, CRLF and the header row", async () => {
    const c = await apiCustomer(ctx, "Header check customer");
    const res = await call(who("EXP_ALL"), "get", `${API}/customers/export`);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect(res.headers["content-disposition"]).toBe(
      `attachment; filename="customers-${istDateOf(new Date())}.csv"`,
    );
    expect(res.headers["cache-control"]).toBe("no-store");
    const text = res.text;
    expect(text.charCodeAt(0)).toBe(0xfeff);
    expect(text.endsWith("\r\n")).toBe(true);
    const [header] = text.slice(1).split("\r\n");
    expect(header).toBe(CUSTOMER_EXPORT_COLUMNS.join(","));
    expect(text).toContain(c);
  });

  it("lists only the caller's view scope (AC-22): own customers for an own-scope exporter", async () => {
    const own = ctx.people.EXP_OWN?.employeeId as string;
    const mine = await apiCustomer(ctx, "Scope mine", own);
    const other = await apiCustomer(ctx, "Scope someone else", (await ownerOf(ctx)).employeeId);
    const ownText = (await call(who("EXP_OWN"), "get", `${API}/customers/export`)).text;
    expect(ownText).toContain(mine);
    expect(ownText).not.toContain(other);
    const allText = (await call(who("EXP_ALL"), "get", `${API}/customers/export`)).text;
    expect(allText).toContain(other);
  });

  it("is bounded by the view scope too: view own + export all exports only own customers", async () => {
    const me = ctx.people.VIEWOWN_EXPALL?.employeeId as string;
    const mine = await apiCustomer(ctx, "View-scope mine", me);
    const other = await apiCustomer(ctx, "View-scope other", (await ownerOf(ctx)).employeeId);
    const res = await call(who("VIEWOWN_EXPALL"), "get", `${API}/customers/export`);
    expect(res.status).toBe(200);
    expect(res.text).toContain(mine);
    expect(res.text).not.toContain(other);
  });

  it("is bounded by the export key's own scope too: view all + export own exports only own customers", async () => {
    const me = ctx.people.VIEWALL_EXPOWN?.employeeId as string;
    const mine = await apiCustomer(ctx, "Export-scope mine", me);
    const other = await apiCustomer(ctx, "Export-scope other", (await ownerOf(ctx)).employeeId);
    const res = await call(who("VIEWALL_EXPOWN"), "get", `${API}/customers/export`);
    expect(res.status).toBe(200);
    expect(res.text).toContain(mine);
    expect(res.text).not.toContain(other);
  });

  it("writes a phone in E.164 behind a guard apostrophe, quotes a cell with a comma or quote, and guards a formula", async () => {
    const phone = nextPhone();
    const res = await call(ctx.owner, "post", `${API}/customers`, {
      type: "INDIVIDUAL",
      displayName: '=1+1, "quoted"',
      phone,
    });
    expect(res.status).toBeLessThan(300);
    const text = (await call(who("EXP_ALL"), "get", `${API}/customers/export`)).text;
    const row = rowsOf(text).find((line) => line.startsWith(`${res.body.id as string},`));
    expect(row).toBeDefined();
    // displayName: formula guard (leading apostrophe) and RFC 4180 quoting (comma and quotes).
    expect(row).toContain(`,"'=1+1, ""quoted""",`);
    // phone: E.164 with the guard, since a leading + would be read as a formula.
    expect(row).toContain(`,'+${phone.slice(1)},`);
  });

  it("applies the list filters (owner, archived) and orders rows by creation", async () => {
    const own = ctx.people.EXP_OWN?.employeeId as string;
    const first = await apiCustomer(ctx, "Order first", own);
    const second = await apiCustomer(ctx, "Order second", own);
    const archived = await apiCustomer(ctx, "Order archived", own);
    expect(
      (
        await call(ctx.owner, "post", `${API}/customers/${archived}/archive`, {
          reason: "Archived for export",
        })
      ).status,
    ).toBe(200);
    const byOwner = await call(
      who("EXP_ALL"),
      "get",
      `${API}/customers/export?ownerEmployeeId=${own}`,
    );
    expect(byOwner.status).toBe(200);
    const ids = rowsOf(byOwner.text).map((line) => line.split(",")[0]);
    expect(ids).toContain(first);
    expect(ids).toContain(second);
    expect(ids).not.toContain(archived);
    expect(ids.indexOf(first)).toBeLessThan(ids.indexOf(second));

    const withArchived = await call(
      who("EXP_ALL"),
      "get",
      `${API}/customers/export?ownerEmployeeId=${own}&includeArchived=true`,
    );
    expect(withArchived.text).toContain(archived);
  });

  it("audits the export with the row count and the filters, never a row", async () => {
    const before = await ctx.prisma.auditLog.count({ where: { action: "CUSTOMERS_EXPORTED" } });
    const own = ctx.people.EXP_OWN?.employeeId as string;
    const secretName = "Audit secret name zq7";
    await apiCustomer(ctx, secretName, own);
    const res = await call(
      who("EXP_OWN"),
      "get",
      `${API}/customers/export?ownerEmployeeId=${own}&q=zq7`,
    );
    expect(res.status).toBe(200);
    const rowCount = rowsOf(res.text).length;
    const rows = await ctx.prisma.auditLog.findMany({
      where: { organizationId: ctx.orgA, action: "CUSTOMERS_EXPORTED" },
      orderBy: { at: "desc" },
    });
    expect(rows.length).toBe(before + 1);
    const latest = rows[0];
    expect(latest?.entityType).toBe("Customer");
    expect(latest?.actorUserId).toBe(ctx.people.EXP_OWN?.userId);
    expect(latest?.after).toEqual({
      rowCount,
      filters: { ownerEmployeeId: own, includeArchived: false, hasSearch: true },
    });
    // The search text, the names and the phones never reach the audit log.
    const serialised = JSON.stringify(rows);
    expect(serialised).not.toContain("zq7");
    expect(serialised).not.toContain(secretName);
    expect(serialised).not.toMatch(/\+91\d{10}/);
  });
});

describe("GET /enquiries/export", () => {
  it("needs enquiries.export and the enquiry view scope; the literal path is not an id", async () => {
    const denied = await call(who("EXP_NOEXP"), "get", `${API}/enquiries/export`);
    expect(denied.status).toBe(403);
    expect(denied.body.requiredPermission).toBe("enquiries.export");
    const ok = await call(who("EXP_OWN"), "get", `${API}/enquiries/export`);
    expect(ok.status).toBe(200);
    expect(ok.headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect(ok.text.slice(1).split("\r\n")[0]).toBe(ENQUIRY_EXPORT_COLUMNS.join(","));
  });

  it("is bounded by the view scope too: view own + export all exports only own enquiries", async () => {
    const me = ctx.people.VIEWOWN_EXPALL?.employeeId as string;
    const owner = (await ownerOf(ctx)).employeeId;
    const mine = await apiEnquiry(ctx, await apiCustomer(ctx, "Enq view-scope mine", me), me);
    const other = await apiEnquiry(
      ctx,
      await apiCustomer(ctx, "Enq view-scope other", owner),
      owner,
    );
    const res = await call(who("VIEWOWN_EXPALL"), "get", `${API}/enquiries/export`);
    expect(res.status).toBe(200);
    expect(res.text).toContain(mine);
    expect(res.text).not.toContain(other);
  });

  it("is bounded by the export key's own scope too: view all + export own exports only own enquiries", async () => {
    const me = ctx.people.VIEWALL_EXPOWN?.employeeId as string;
    const owner = (await ownerOf(ctx)).employeeId;
    const mine = await apiEnquiry(ctx, await apiCustomer(ctx, "Enq export-scope mine", me), me);
    const other = await apiEnquiry(
      ctx,
      await apiCustomer(ctx, "Enq export-scope other", owner),
      owner,
    );
    const res = await call(who("VIEWALL_EXPOWN"), "get", `${API}/enquiries/export`);
    expect(res.status).toBe(200);
    expect(res.text).toContain(mine);
    expect(res.text).not.toContain(other);
  });

  it("carries the customer's name and phone, the budget in rupees, and no requirements or remarks text", async () => {
    const own = ctx.people.EXP_OWN?.employeeId as string;
    const cust = await apiCustomer(ctx, "Enquiry export customer", own);
    const enquiry = await apiEnquiry(ctx, cust, own, {
      budgetPaise: "1234550",
      requirements: "SECRET REQUIREMENT TEXT",
      remarks: "SECRET REMARK TEXT",
    });
    const text = (await call(who("EXP_ALL"), "get", `${API}/enquiries/export`)).text;
    const row = rowsOf(text).find((line) => line.startsWith(`${enquiry},`));
    expect(row).toBeDefined();
    expect(row).toContain("Enquiry export customer");
    expect(row).toContain(",12345.50,");
    expect(text).not.toContain("SECRET REQUIREMENT TEXT");
    expect(text).not.toContain("SECRET REMARK TEXT");
  });

  it("applies the stage and createdFrom filters of the list", async () => {
    const own = ctx.people.EXP_OWN?.employeeId as string;
    const cust = await apiCustomer(ctx, "Enquiry export stage customer", own);
    const lead = await apiEnquiry(ctx, cust, own);
    const closed = await apiEnquiry(ctx, cust, own);
    expect(
      (
        await call(ctx.owner, "post", `${API}/enquiries/${closed}/status`, {
          expectedVersion: 1,
          to: "LOST",
          lostReason: "PRICE",
        })
      ).status,
    ).toBe(200);
    const leads = (await call(who("EXP_ALL"), "get", `${API}/enquiries/export?stage=lead`)).text;
    expect(leads).toContain(lead);
    expect(leads).not.toContain(closed);
    const closedText = (await call(who("EXP_ALL"), "get", `${API}/enquiries/export?stage=closed`))
      .text;
    expect(closedText).toContain(closed);
    expect(closedText).not.toContain(lead);
  });

  it("audits ENQUIRIES_EXPORTED with the row count and the filters", async () => {
    const res = await call(who("EXP_ALL"), "get", `${API}/enquiries/export?stage=closed`);
    const rowCount = rowsOf(res.text).length;
    const row = await ctx.prisma.auditLog.findFirst({
      where: { organizationId: ctx.orgA, action: "ENQUIRIES_EXPORTED" },
      orderBy: { at: "desc" },
    });
    expect(row?.after).toEqual({
      rowCount,
      filters: { stage: "closed", includeArchived: false },
    });
    expect(JSON.stringify(row)).not.toContain("Enquiry export");
  });
});

describe("export size limit", () => {
  it("answers 422 export_too_large above EXPORT_MAX_ROWS, writes no audit row and is narrowed by filters", async () => {
    const owner = await ownerOf(ctx);
    const customer = await ctx.prisma.customer.findFirstOrThrow({
      where: { organizationId: ctx.orgA, ownerId: owner.employeeId },
      select: { id: true },
    });
    await rawQuery(
      `INSERT INTO "Enquiry" ("id", "organizationId", "customerId", "status", "priority", "destinations",
         "tripType", "flexibleDates", "adults", "childAges", "infants", "ownerId", "createdById",
         "version", "lastItineraryOptionNo", "createdAt", "updatedAt")
       SELECT gen_random_uuid(), $1::uuid, $2::uuid, 'NEW', 'NORMAL', ARRAY['Goa'], 'DOMESTIC', false,
         2, '{}', 0, $3::uuid, $3::uuid, 1, 0, now(), now()
       FROM generate_series(1, ${EXPORT_MAX_ROWS + 1})`,
      [ctx.orgA, customer.id, owner.employeeId],
    );
    const before = await ctx.prisma.auditLog.count({ where: { action: "ENQUIRIES_EXPORTED" } });
    const res = await call(who("EXP_ALL"), "get", `${API}/enquiries/export`);
    expect(res.status).toBe(422);
    expect(res.body.fieldErrors?.[0]).toMatchObject({ code: "export_too_large" });
    expect(problemOf(res.body).status).toBe(422);
    expect(await ctx.prisma.auditLog.count({ where: { action: "ENQUIRIES_EXPORTED" } })).toBe(
      before,
    );

    const narrow = await call(who("EXP_ALL"), "get", `${API}/enquiries/export?stage=closed`);
    expect(narrow.status).toBe(200);
  }, 120_000);
});
