/**
 * FIN-007-BE unit tests (D-096): the receipt TCS figures as worked examples (T5, T6 and rounding), the stored
 * column round trip, the booking summary rules, and the receipt PDF HTML lines (old snapshots unchanged).
 */
import { describe, expect, it } from "vitest";
import { receiptSnapshotSchema, type ReceiptSnapshot } from "@ghar/contracts";
import {
  computeTcs,
  tcsColumnsOf,
  tcsOfColumns,
  tcsSummaryOf,
  tcsView,
  type FrozenTcs,
} from "../src/payments/tcs";
import { receiptHtml } from "../src/payments/receipt-template";

const APPROVED = { code: "TCS_OVERSEAS_PKG", rateBps: 200, status: "APPROVED" };
const PENDING = { code: "TCS_OVERSEAS_PKG", rateBps: 200, status: "PENDING_CA" };

describe("computeTcs (T5: 2% per receipt, no threshold)", () => {
  it("₹90,000 at 2% is ₹1,800 (9,000,000 paise → 180,000 paise), estimate while PENDING_CA", () => {
    expect(computeTcs(9_000_000n, PENDING)).toEqual({
      status: "COLLECTED",
      ruleCode: "TCS_OVERSEAS_PKG",
      rateBps: 200,
      basePaise: 9_000_000n,
      tcsPaise: 180_000n,
      estimate: true,
    });
  });

  it("₹2,10,000 at 2% is ₹4,200; an APPROVED rule is not an estimate", () => {
    const f = computeTcs(21_000_000n, APPROVED);
    expect(f).toMatchObject({ status: "COLLECTED", tcsPaise: 420_000n, estimate: false });
  });

  it("rounds half away from zero: ₹10,000.25 at 2% is 20000.5 paise → 20001 paise (₹200.01)", () => {
    expect(computeTcs(1_000_025n, APPROVED)).toMatchObject({ tcsPaise: 20_001n });
  });

  it("rounds down below half: 1,000,024 paise at 2% → 20000 paise", () => {
    expect(computeTcs(1_000_024n, APPROVED)).toMatchObject({ tcsPaise: 20_000n });
  });

  it("no rule on the date → RULE_NOT_CONFIGURED with the base only", () => {
    expect(computeTcs(1_000_000n, null)).toEqual({
      status: "RULE_NOT_CONFIGURED",
      basePaise: 1_000_000n,
    });
  });
});

describe("views and stored columns", () => {
  it("the view carries integer-paise strings and passes the contract", () => {
    const f = computeTcs(9_000_000n, PENDING);
    expect(tcsView(f)).toEqual({
      status: "COLLECTED",
      ruleCode: "TCS_OVERSEAS_PKG",
      rateBps: 200,
      basePaise: "9000000",
      tcsPaise: "180000",
      estimate: true,
    });
    expect(tcsView({ status: "RULE_NOT_CONFIGURED", basePaise: 5n })).toEqual({
      status: "RULE_NOT_CONFIGURED",
      basePaise: "5",
    });
  });

  it("columns round-trip: frozen → columns → frozen; null for a payment without TCS", () => {
    const f = computeTcs(9_000_000n, APPROVED);
    expect(tcsOfColumns(tcsColumnsOf(f))).toEqual(f);
    const missing: FrozenTcs = { status: "RULE_NOT_CONFIGURED", basePaise: 7n };
    expect(tcsOfColumns(tcsColumnsOf(missing))).toEqual(missing);
    expect(tcsColumnsOf(null)).toEqual({
      tcsStatus: null,
      tcsRuleCode: null,
      tcsRateBps: null,
      tcsBasePaise: null,
      tcsPaise: null,
      tcsEstimate: null,
    });
    expect(tcsOfColumns(tcsColumnsOf(null))).toBeNull();
  });
});

describe("tcsSummaryOf", () => {
  const collected = (tcsPaise: bigint, estimate = true): FrozenTcs => ({
    status: "COLLECTED",
    ruleCode: "TCS_OVERSEAS_PKG",
    rateBps: 200,
    basePaise: tcsPaise * 50n,
    tcsPaise,
    estimate,
  });

  it("null for a booking without TCS", () => {
    expect(
      tcsSummaryOf([{ status: "RECEIVED", tcs: collected(1n), reversed: false }], false),
    ).toBeNull();
  });

  it("collected = Σ COLLECTED of RECEIVED, non-reversed; a reversal drops out, a refund does not", () => {
    const s = tcsSummaryOf(
      [
        { status: "RECEIVED", tcs: collected(180_000n), reversed: false },
        { status: "RECEIVED", tcs: collected(420_000n, false), reversed: false },
        { status: "RECEIVED", tcs: collected(99_999n), reversed: true },
        { status: "PENDING", tcs: null, reversed: false },
        { status: "FAILED", tcs: null, reversed: false },
      ],
      true,
    );
    expect(s).toEqual({ collectedPaise: "600000", receiptsWithoutRule: 0, estimate: true });
  });

  it("counts receipts without a rule (not reversed) and flags the estimate only for a counted collected figure", () => {
    const s = tcsSummaryOf(
      [
        {
          status: "RECEIVED",
          tcs: { status: "RULE_NOT_CONFIGURED", basePaise: 10n },
          reversed: false,
        },
        {
          status: "RECEIVED",
          tcs: { status: "RULE_NOT_CONFIGURED", basePaise: 10n },
          reversed: true,
        },
        { status: "RECEIVED", tcs: collected(5n, false), reversed: false },
      ],
      true,
    );
    expect(s).toEqual({ collectedPaise: "5", receiptsWithoutRule: 1, estimate: false });
  });
});

describe("receipt PDF lines (receiptHtml)", () => {
  const base = receiptSnapshotSchema.parse({
    receiptNumber: "R-2026-0001",
    issuedAt: "2026-12-24T05:00:00.000Z",
    organization: { legalName: "Ghar Beyond Travel", tradeName: "Ghar Beyond" },
    customerName: "Asha",
    bookingNumber: "B-2026-0001",
    amountPaise: "9000000",
    method: "BANK_TRANSFER",
    receivedOn: "2026-12-24",
    reference: null,
    recordedByName: "Accounts",
  });
  const withTcs = (tcs: ReceiptSnapshot["tcs"]): ReceiptSnapshot => ({ ...base, tcs });

  it("an old snapshot without tcs renders the plain amount row, no TCS", () => {
    const html = receiptHtml(base);
    expect(html).toContain("Amount received (INR)");
    expect(html).not.toContain("TCS");
  });

  it("a collected TCS shows the package amount, the TCS and the total, and the provisional notice", () => {
    const html = receiptHtml(
      withTcs({
        status: "COLLECTED",
        ruleCode: "TCS_OVERSEAS_PKG",
        rateBps: 200,
        basePaise: "9000000",
        tcsPaise: "180000",
        estimate: true,
      }),
    );
    expect(html).toContain("Package amount");
    expect(html).toContain("TCS collected (2.00%)");
    expect(html).toContain("Total received");
    expect(html).toContain("90,000.00");
    expect(html).toContain("1,800.00");
    expect(html).toContain("91,800.00");
    expect(html).toContain("TCS rate provisional, pending CA confirmation.");
    expect(html).not.toContain("Amount received (INR)");
  });

  it("no rule on the date shows the amount and the rule-not-configured line", () => {
    const html = receiptHtml(withTcs({ status: "RULE_NOT_CONFIGURED", basePaise: "9000000" }));
    expect(html).toContain("TCS: rule not configured for this date");
    expect(html).not.toContain("Total received");
  });
});
