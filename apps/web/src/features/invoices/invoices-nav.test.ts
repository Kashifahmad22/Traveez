import { describe, expect, it } from "vitest";
import { makeGrantedUser } from "@/test/fixtures";
import { canSee, visibleNav } from "@/app/shell/access";
import { allNavItems } from "@/app/shell/nav-config";
import { INVOICES_PATH } from "./paths";
import { canIssueInvoice, canSeeInvoices } from "./permissions";

const SENSITIVE = { sensitive: ["sensitive.customer_payments"] as const };

describe("invoice navigation and gates", () => {
  it("lists Invoices under Finance only with finance.view and the customer payments key", () => {
    const item = allNavItems().find((i) => i.to === INVOICES_PATH);
    expect(item?.label).toBe("Invoices");
    if (!item) return;
    expect(canSee(makeGrantedUser(["finance.view"]), item.requires)).toBe(false);
    expect(
      canSee(
        makeGrantedUser(["finance.view"], { sensitive: [...SENSITIVE.sensitive] }),
        item.requires,
      ),
    ).toBe(true);
    const finance = visibleNav(makeGrantedUser(["finance.view"])).find(
      (g) => g.label === "Finance",
    );
    expect(finance?.items.map((i) => i.label)).not.toContain("Invoices");
  });

  it("gates the booking section and the issue action on the same keys", () => {
    const viewer = makeGrantedUser(["finance.view"], { sensitive: [...SENSITIVE.sensitive] });
    expect(canSeeInvoices(viewer)).toBe(true);
    expect(canIssueInvoice(viewer)).toBe(false);
    const noSensitive = makeGrantedUser(["finance.view", "finance.create"]);
    expect(canSeeInvoices(noSensitive)).toBe(false);
    expect(canIssueInvoice(noSensitive)).toBe(false);
    const issuer = makeGrantedUser(["finance.view", "finance.create"], {
      sensitive: [...SENSITIVE.sensitive],
    });
    expect(canIssueInvoice(issuer)).toBe(true);
  });
});
