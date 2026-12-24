/**
 * FIN-007-BE: TCS on overseas-package receipts (D-096, FINANCIAL_AND_GST_RULES §5 step 7, §6, T5, T6). Pure: no I/O,
 * no Prisma types. The rule itself is data (a TaxRule, looked up by the receipt date in pricing-data); this module
 * turns a receipt amount and the rule found for its date into the frozen figures, and the frozen figures into the
 * contract views. Money is integer paise (bigint); the rate is applied with `applyBps` (half away from zero).
 *
 *  - COLLECTED: rule found on receivedOn; tcsPaise = applyBps(base, rateBps); estimate = rule is not APPROVED.
 *  - RULE_NOT_CONFIGURED: no rule on receivedOn; no amount, the receipt is still recorded.
 *  - Reversed receipts leave the collected total and the register (a negative row); refunds do not.
 */
import { applyBps } from "@ghar/money";
import {
  type BookingTcsSummary,
  type PaymentStatus,
  type PaymentTcs,
  bookingTcsSummarySchema,
  paymentTcsSchema,
} from "@ghar/contracts";

/** The rule facts the receipt needs (the TaxRule row, reduced). */
export interface TcsRuleFacts {
  code: string;
  rateBps: number;
  status: string;
}

/** The TCS frozen on one RECEIVED payment, in integer paise. */
export type FrozenTcs =
  | {
      status: "COLLECTED";
      ruleCode: string;
      rateBps: number;
      basePaise: bigint;
      tcsPaise: bigint;
      estimate: boolean;
    }
  | { status: "RULE_NOT_CONFIGURED"; basePaise: bigint };

/** The TCS of a receipt of `amountPaise` on the day whose rule is `rule` (null when none applies that day). */
export function computeTcs(amountPaise: bigint, rule: TcsRuleFacts | null): FrozenTcs {
  if (rule === null) return { status: "RULE_NOT_CONFIGURED", basePaise: amountPaise };
  return {
    status: "COLLECTED",
    ruleCode: rule.code,
    rateBps: rule.rateBps,
    basePaise: amountPaise,
    tcsPaise: applyBps(amountPaise, rule.rateBps),
    estimate: rule.status !== "APPROVED",
  };
}

/** The contract view of a frozen TCS (amounts as integer-paise strings). */
export function tcsView(f: FrozenTcs): PaymentTcs {
  if (f.status === "RULE_NOT_CONFIGURED") {
    return paymentTcsSchema.parse({
      status: "RULE_NOT_CONFIGURED",
      basePaise: f.basePaise.toString(),
    });
  }
  return paymentTcsSchema.parse({
    status: "COLLECTED",
    ruleCode: f.ruleCode,
    rateBps: f.rateBps,
    basePaise: f.basePaise.toString(),
    tcsPaise: f.tcsPaise.toString(),
    estimate: f.estimate,
  });
}

/** The TCS columns of a payment row, as stored (null when the payment carries no TCS). */
export interface StoredTcsColumns {
  tcsStatus: "COLLECTED" | "RULE_NOT_CONFIGURED" | null;
  tcsRuleCode: string | null;
  tcsRateBps: number | null;
  tcsBasePaise: bigint | null;
  tcsPaise: bigint | null;
  tcsEstimate: boolean | null;
}

/** The frozen TCS of a stored payment row, or null. */
export function tcsOfColumns(c: StoredTcsColumns): FrozenTcs | null {
  if (c.tcsStatus === null) return null;
  if (c.tcsBasePaise === null) throw new Error("A frozen TCS has no base amount");
  if (c.tcsStatus === "RULE_NOT_CONFIGURED") {
    return { status: "RULE_NOT_CONFIGURED", basePaise: c.tcsBasePaise };
  }
  if (
    c.tcsRuleCode === null ||
    c.tcsRateBps === null ||
    c.tcsPaise === null ||
    c.tcsEstimate === null
  ) {
    throw new Error("A collected TCS is incomplete");
  }
  return {
    status: "COLLECTED",
    ruleCode: c.tcsRuleCode,
    rateBps: c.tcsRateBps,
    basePaise: c.tcsBasePaise,
    tcsPaise: c.tcsPaise,
    estimate: c.tcsEstimate,
  };
}

/** The Prisma columns a frozen TCS is written with (all null for a payment without TCS). */
export function tcsColumnsOf(f: FrozenTcs | null): StoredTcsColumns {
  if (f === null) {
    return {
      tcsStatus: null,
      tcsRuleCode: null,
      tcsRateBps: null,
      tcsBasePaise: null,
      tcsPaise: null,
      tcsEstimate: null,
    };
  }
  if (f.status === "RULE_NOT_CONFIGURED") {
    return {
      tcsStatus: "RULE_NOT_CONFIGURED",
      tcsRuleCode: null,
      tcsRateBps: null,
      tcsBasePaise: f.basePaise,
      tcsPaise: null,
      tcsEstimate: null,
    };
  }
  return {
    tcsStatus: "COLLECTED",
    tcsRuleCode: f.ruleCode,
    tcsRateBps: f.rateBps,
    tcsBasePaise: f.basePaise,
    tcsPaise: f.tcsPaise,
    tcsEstimate: f.estimate,
  };
}

/** One ledger row as the TCS summary reads it. */
export interface TcsLedgerRow {
  status: PaymentStatus;
  tcs: FrozenTcs | null;
  /** True when a REVERSAL cancels the receipt. */
  reversed: boolean;
}

/**
 * The booking's TCS figures: collected = Σ COLLECTED tcsPaise of RECEIVED, non-reversed payments; receiptsWithoutRule
 * counts the RECEIVED, non-reversed RULE_NOT_CONFIGURED ones; estimate when a counted figure is an estimate.
 * Null for a booking without TCS (`applicable` false). Never feeds received, outstanding or status.
 */
export function tcsSummaryOf(
  rows: readonly TcsLedgerRow[],
  applicable: boolean,
): BookingTcsSummary | null {
  if (!applicable) return null;
  let collected = 0n;
  let withoutRule = 0;
  let estimate = false;
  for (const r of rows) {
    if (r.status !== "RECEIVED" || r.reversed || r.tcs === null) continue;
    if (r.tcs.status === "RULE_NOT_CONFIGURED") {
      withoutRule += 1;
    } else {
      collected += r.tcs.tcsPaise;
      if (r.tcs.estimate) estimate = true;
    }
  }
  return bookingTcsSummarySchema.parse({
    collectedPaise: collected.toString(),
    receiptsWithoutRule: withoutRule,
    estimate,
  });
}
