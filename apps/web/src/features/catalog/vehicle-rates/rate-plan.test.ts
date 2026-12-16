import { describe, expect, it } from "vitest";
import { transportRate } from "@/test/transport-rates-fixtures";
import {
  emptyChargeValues,
  emptyRateValues,
  firstUnusedChargeType,
  groupRatesByBasis,
  planReviseReason,
  planTransportRate,
  rateValues,
  type RateFormValues,
} from "./rate-plan";

const DATES = { validFrom: "2026-12-01", validTo: "2027-03-31" };

function values(overrides: Partial<RateFormValues> = {}): RateFormValues {
  return {
    ...emptyRateValues(DATES),
    name: "Winter local",
    amount: "3,500",
    ...overrides,
  };
}

describe("transport rate plan: basis decides the fields sent", () => {
  it("a per-day rate sends the amount in paise, km included and the extra-km price, and no route", () => {
    const plan = planTransportRate(
      values({ basis: "PER_DAY", includedKm: "80", extraKmPrice: "12" }),
    );
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.body).toMatchObject({
      basis: "PER_DAY",
      amountMinor: "350000",
      includedKm: 80,
      extraKmMinor: "1200",
      minKmPerDay: null,
      routeFrom: null,
      routeTo: null,
      taxInclusive: false,
    });
  });

  it("a per-km rate sends the minimum km per day and no included km or extra-km price", () => {
    const plan = planTransportRate(
      values({ basis: "PER_KM", amount: "14.5", minKmPerDay: "250", includedKm: "99" }),
    );
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.body).toMatchObject({
      basis: "PER_KM",
      amountMinor: "1450",
      minKmPerDay: 250,
      includedKm: null,
      extraKmMinor: null,
    });
  });

  it("a transfer sends routeFrom and routeTo and no km fields", () => {
    const plan = planTransportRate(
      values({
        basis: "PER_TRANSFER",
        routeFrom: " Jaipur airport ",
        routeTo: "Udaipur",
        includedKm: "80",
        extraKmPrice: "12",
        minKmPerDay: "100",
      }),
    );
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.body).toMatchObject({
      basis: "PER_TRANSFER",
      routeFrom: "Jaipur airport",
      routeTo: "Udaipur",
      amountMinor: "350000",
      includedKm: null,
      extraKmMinor: null,
      minKmPerDay: null,
    });
  });

  it("a transfer names both places: a missing end is an error on that field", () => {
    const plan = planTransportRate(values({ basis: "PER_TRANSFER", routeFrom: "Jaipur" }));
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    expect(plan.errors.routeTo).toBe("Enter where the transfer ends.");
  });

  it("a package may leave its route empty, but gives both ends or neither", () => {
    const bare = planTransportRate(values({ basis: "PACKAGE", name: "North Goa sightseeing" }));
    expect(bare.ok && bare.body.routeFrom).toBeNull();
    const half = planTransportRate(
      values({ basis: "PACKAGE", name: "North Goa sightseeing", routeTo: "Panjim" }),
    );
    expect(half.ok).toBe(false);
    if (!half.ok) expect(half.errors.routeTo).toBe("Give both route ends or neither.");
  });

  it("a package sends its included km and extra-km price", () => {
    const plan = planTransportRate(
      values({
        basis: "PACKAGE",
        name: "North Goa sightseeing",
        amount: "4000",
        includedKm: "120",
        extraKmPrice: "10",
      }),
    );
    expect(plan.ok && plan.body).toMatchObject({
      basis: "PACKAGE",
      amountMinor: "400000",
      includedKm: 120,
      extraKmMinor: "1000",
      minKmPerDay: null,
    });
  });

  it("refuses a blank amount and a non-numeric km with messages on that field", () => {
    const blank = planTransportRate(values({ amount: "" }));
    expect(blank.ok).toBe(false);
    if (!blank.ok) expect(blank.errors.amount).toBe("Enter an amount, or 0.");
    const km = planTransportRate(values({ basis: "PER_DAY", includedKm: "80.5" }));
    expect(km.ok).toBe(false);
    if (!km.ok) expect(km.errors.includedKm).toBe("Enter whole kilometres, such as 80.");
  });
});

describe("transport rate plan: charges", () => {
  it("an at-actuals charge carries no amount", () => {
    const plan = planTransportRate(
      values({
        charges: [{ type: "TOLL", basis: "AT_ACTUALS", amount: "", name: "" }],
      }),
    );
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.body.charges).toEqual([{ type: "TOLL", basis: "AT_ACTUALS", amountMinor: null }]);
  });

  it("a driver allowance sends its amount in paise and no label", () => {
    const plan = planTransportRate(
      values({
        charges: [{ type: "DRIVER_ALLOWANCE", basis: "PER_DAY", amount: "300", name: "" }],
      }),
    );
    expect(plan.ok && plan.body.charges).toEqual([
      { type: "DRIVER_ALLOWANCE", basis: "PER_DAY", amountMinor: "30000" },
    ]);
  });

  it("an Other charge needs a name, and sends it as the label", () => {
    const missing = planTransportRate(
      values({ charges: [{ type: "OTHER", basis: "PER_TRIP", amount: "500", name: " " }] }),
    );
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.errors["charges.0.name"]).toBe("Name this charge.");

    const named = planTransportRate(
      values({ charges: [{ type: "OTHER", basis: "PER_TRIP", amount: "500", name: "Entry fee" }] }),
    );
    expect(named.ok && named.body.charges[0]).toEqual({
      type: "OTHER",
      basis: "PER_TRIP",
      amountMinor: "50000",
      label: "Entry fee",
    });
  });

  it("the same charge type twice is refused on the list", () => {
    const plan = planTransportRate(
      values({
        charges: [
          { type: "TOLL", basis: "PER_TRIP", amount: "100", name: "" },
          { type: "TOLL", basis: "PER_TRIP", amount: "200", name: "" },
        ],
      }),
    );
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.errors.charges).toBe("List each charge type once");
  });

  it("a new charge row starts with the first type not yet listed", () => {
    expect(firstUnusedChargeType([])).toBe("DRIVER_ALLOWANCE");
    expect(firstUnusedChargeType([emptyChargeValues("DRIVER_ALLOWANCE")])).toBe("NIGHT_CHARGE");
  });
});

describe("transport rate plan: revise and history", () => {
  it("prefills every field of the row, amounts as plain text", () => {
    const values = rateValues(transportRate());
    expect(values).toMatchObject({
      basis: "PER_DAY",
      name: "Winter local",
      amount: "3500.00",
      includedKm: "80",
      extraKmPrice: "12.00",
      minKmPerDay: "",
      reason: "",
    });
    expect(values.charges).toEqual([
      { type: "DRIVER_ALLOWANCE", basis: "PER_DAY", amount: "300.00", name: "" },
      { type: "TOLL", basis: "AT_ACTUALS", amount: "", name: "" },
    ]);
  });

  it("a revision of an unchanged row plans the same amounts back", () => {
    const plan = planTransportRate(rateValues(transportRate()));
    expect(plan.ok && plan.body).toMatchObject({
      amountMinor: "350000",
      extraKmMinor: "1200",
      charges: [
        { type: "DRIVER_ALLOWANCE", basis: "PER_DAY", amountMinor: "30000" },
        { type: "TOLL", basis: "AT_ACTUALS", amountMinor: null },
      ],
    });
  });

  it("the reason must be 5 to 500 characters", () => {
    expect(planReviseReason("  ok  ").ok).toBe(false);
    expect(planReviseReason("Vendor sent a new card").ok).toBe(true);
  });

  it("groups rows by basis in the contract's order and drops empty groups", () => {
    const groups = groupRatesByBasis([
      transportRate({ id: "a", basis: "PACKAGE", name: "Sightseeing" }),
      transportRate({ id: "b", basis: "PER_DAY" }),
    ]);
    expect(groups.map((g) => g.label)).toEqual(["Per day", "Package"]);
  });
});
