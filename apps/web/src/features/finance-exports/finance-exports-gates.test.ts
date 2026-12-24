import { describe, expect, it } from "vitest";
import { makeGrantedUser } from "@/test/fixtures";
import { canSee, visibleNav } from "@/app/shell/access";
import { allNavItems } from "@/app/shell/nav-config";
import { FINANCE_EXPORTS_PATH } from "./paths";
import { downloadableRegisters, hasFinanceExport } from "./permissions";

const CUSTOMER = "sensitive.customer_payments" as const;
const SUPPLIER = "sensitive.supplier_payments" as const;

function exportsItem() {
  const item = allNavItems().find((i) => i.to === FINANCE_EXPORTS_PATH);
  if (!item) throw new Error("Exports nav item missing");
  return item;
}

describe("accountant exports: navigation gate", () => {
  it("lists Exports under Finance with the label 'Exports'", () => {
    expect(exportsItem().label).toBe("Exports");
    const finance = visibleNav(
      makeGrantedUser(["finance.view", "finance.export"], { sensitive: [CUSTOMER] }),
    ).find((g) => g.label === "Finance");
    expect(finance?.items.map((i) => i.label)).toContain("Exports");
  });

  it("needs finance.export plus at least one payments sensitive key", () => {
    const item = exportsItem();
    expect(
      canSee(makeGrantedUser(["finance.view"], { sensitive: [CUSTOMER, SUPPLIER] }), item.requires),
    ).toBe(false);
    expect(canSee(makeGrantedUser(["finance.export"]), item.requires)).toBe(false);
    expect(
      canSee(makeGrantedUser(["finance.export"], { sensitive: [CUSTOMER] }), item.requires),
    ).toBe(true);
    expect(
      canSee(makeGrantedUser(["finance.export"], { sensitive: [SUPPLIER] }), item.requires),
    ).toBe(true);
    expect(
      canSee(
        makeGrantedUser(["finance.export"], { sensitive: ["sensitive.margins"] }),
        item.requires,
      ),
    ).toBe(false);
  });

  it("hides Exports from a user without finance.export even with every payments key", () => {
    const user = makeGrantedUser(["finance.view"], { sensitive: [CUSTOMER, SUPPLIER] });
    expect(canSee(user, exportsItem().requires)).toBe(false);
  });
});

describe("accountant exports: register permissions", () => {
  it("lists sales, receipts and the TCS register for customer payments access only", () => {
    const user = makeGrantedUser(["finance.export"], { sensitive: [CUSTOMER] });
    expect(downloadableRegisters(user)).toEqual([
      "sales-register",
      "receipts-register",
      "tcs-register",
    ]);
  });

  it("lists purchase and supplier payments registers for supplier payments access only", () => {
    const user = makeGrantedUser(["finance.export"], { sensitive: [SUPPLIER] });
    expect(downloadableRegisters(user)).toEqual([
      "purchase-register",
      "supplier-payments-register",
    ]);
  });

  it("lists nothing without finance.export", () => {
    const user = makeGrantedUser(["finance.view"], { sensitive: [CUSTOMER, SUPPLIER] });
    expect(hasFinanceExport(user)).toBe(false);
    expect(downloadableRegisters(user)).toEqual([]);
  });
});
