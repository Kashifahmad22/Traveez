/**
 * QUO-001-BE pure rules (unit): approval reasons with exact integer boundaries, pre-filled lines from
 * an itinerary, quotation numbering and the Asia/Kolkata calendar, and the bigint JSON codec of the
 * stored engine output; the QUO-003 self-approval predicate (D-088).
 */
import { describe, expect, it } from "vitest";
import { decodeBig, encodeBig } from "../src/quotations/quotation-json";
import { kolkataToday, kolkataYear, quotationNumber } from "../src/quotations/quotation-lock";
import {
  approvalReasonsOf,
  type ItineraryDay,
  prefillLines,
  selfApprovalForbidden,
} from "../src/quotations/quotation-rules";

const totals = (
  o: Partial<Record<"listPricePaise" | "discountPaise" | "sellExTaxPaise" | "marginPaise", bigint>>,
) => ({
  listPricePaise: 10_000n,
  discountPaise: 0n,
  sellExTaxPaise: 4_600_000n,
  marginPaise: 600_000n,
  ...o,
});

describe("approval reasons", () => {
  it("none when there is no discount and the margin is above the floor", () => {
    expect(approvalReasonsOf(totals({}), 0, 0)).toEqual([]);
  });

  it("DISCOUNT_ABOVE_LIMIT is exact: 500 bps of the list price is allowed at a 500 bps limit", () => {
    const t = totals({ listPricePaise: 10_000n, discountPaise: 500n });
    expect(approvalReasonsOf(t, 500, 0)).toEqual([]);
    expect(approvalReasonsOf(t, 499, 0)).toEqual(["DISCOUNT_ABOVE_LIMIT"]);
  });

  it("any discount needs approval for a finalizer with no discount limit (0 bps)", () => {
    expect(approvalReasonsOf(totals({ discountPaise: 1n }), 0, 0)).toEqual([
      "DISCOUNT_ABOVE_LIMIT",
    ]);
  });

  it("BELOW_MARGIN_FLOOR uses the exact margin ratio (ORC-005 example: 1304.3 bps)", () => {
    // margin 600000 / sell 4600000 = 1304.35 bps: the floor 1304 is met, 1305 is not.
    expect(approvalReasonsOf(totals({}), 0, 1304)).toEqual([]);
    expect(approvalReasonsOf(totals({}), 0, 1305)).toEqual(["BELOW_MARGIN_FLOOR"]);
  });

  it("a negative margin is below any floor, and a zero sell with zero margin is not", () => {
    expect(approvalReasonsOf(totals({ sellExTaxPaise: 0n, marginPaise: -1n }), 0, 0)).toEqual([
      "BELOW_MARGIN_FLOOR",
    ]);
    expect(approvalReasonsOf(totals({ sellExTaxPaise: 0n, marginPaise: 0n }), 0, 500)).toEqual([]);
  });

  it("both reasons can apply together, discount first", () => {
    const t = totals({ discountPaise: 2_000n, marginPaise: 100_000n });
    expect(approvalReasonsOf(t, 0, 5000)).toEqual(["DISCOUNT_ABOVE_LIMIT", "BELOW_MARGIN_FLOOR"]);
  });
});

describe("pre-filled lines", () => {
  const day = (items: unknown[]) => ({ items }) as unknown as ItineraryDay;

  it("hotel stays, vehicles and activities in day order; notes are not quoted", () => {
    const lines = prefillLines([
      day([
        {
          id: "h1",
          kind: "HOTEL_STAY",
          hotel: { name: "Palm Resort" },
          nights: 2,
          rooms: 2,
          mealPlan: "CP",
        },
        { id: "v1", kind: "VEHICLE", vehicle: { name: "Sedan" } },
      ]),
      day([
        { id: "a1", kind: "ACTIVITY", title: "Beach tour" },
        { id: "n1", kind: "NOTE", description: "Carry sunscreen" },
        { id: "a2", kind: "ACTIVITY", title: null },
      ]),
    ] as ItineraryDay[]);
    expect(lines).toEqual([
      { category: "HOTEL", description: "Palm Resort, 2 night(s), 2 room(s), CP", quantity: 4 },
      { category: "TRANSPORT", description: "Sedan", quantity: 1 },
      { category: "ACTIVITY", description: "Beach tour", quantity: 1 },
      { category: "ACTIVITY", description: "", quantity: 1 },
    ]);
  });

  it("a hotel stay without a meal plan has no meal plan suffix", () => {
    const [line] = prefillLines([
      day([
        {
          id: "h",
          kind: "HOTEL_STAY",
          hotel: { name: "Lake View" },
          nights: 1,
          rooms: 1,
          mealPlan: null,
        },
      ]),
    ] as ItineraryDay[]);
    expect(line?.description).toBe("Lake View, 1 night(s), 1 room(s)");
  });
});

describe("numbering and the Asia/Kolkata calendar", () => {
  it("Q-<year>-<sequence of at least four digits>", () => {
    expect(quotationNumber(2026, 7)).toBe("Q-2026-0007");
    expect(quotationNumber(2026, 12_345)).toBe("Q-2026-12345");
  });

  it("the year and the quote date are the Asia/Kolkata calendar (IST is UTC+5:30)", () => {
    // 18:45 UTC on 31 December is 00:15 IST on 1 January.
    const at = new Date("2026-12-31T18:45:00Z");
    expect(kolkataYear(at)).toBe(2027);
    expect(kolkataToday(at)).toBe("2027-01-01");
    expect(kolkataToday(new Date("2026-12-09T10:00:00Z"))).toBe("2026-12-09");
  });
});

describe("stored engine JSON codec", () => {
  it("round-trips bigints, nested and in arrays, and keeps every other value", () => {
    const value = { a: 1n, b: [{ c: 2n ** 80n, d: "x" }], e: null, f: true };
    const stored = JSON.parse(JSON.stringify(encodeBig(value)));
    expect(stored.a).toEqual({ $bigint: "1" });
    expect(decodeBig(stored)).toEqual(value);
  });

  it("drops undefined members and refuses a corrupted bigint marker", () => {
    expect(encodeBig({ a: undefined, b: 1n })).toEqual({ b: { $bigint: "1" } });
    expect(() => decodeBig({ $bigint: "1.5" })).toThrow(/not an integer/);
  });
});

describe("self-approval control (QUO-003, D-088)", () => {
  const me = "00000000-0000-4000-8000-00000000000a";
  const other = "00000000-0000-4000-8000-00000000000b";
  const base = {
    forbidSelfApproval: true,
    callerIsOwner: false,
    callerEmployeeId: me,
    finalizedById: me,
  };

  it("blocks the finaliser while the setting is on (default)", () => {
    expect(selfApprovalForbidden(base)).toBe(true);
  });

  it("allows a colleague, whoever finalised", () => {
    expect(selfApprovalForbidden({ ...base, finalizedById: other })).toBe(false);
  });

  it("exempts the organisation owner, even when they finalised", () => {
    expect(selfApprovalForbidden({ ...base, callerIsOwner: true })).toBe(false);
  });

  it("allows the finaliser once the setting is off", () => {
    expect(selfApprovalForbidden({ ...base, forbidSelfApproval: false })).toBe(false);
  });

  it("does not block when the version has no recorded finaliser", () => {
    expect(selfApprovalForbidden({ ...base, finalizedById: null })).toBe(false);
  });
});
