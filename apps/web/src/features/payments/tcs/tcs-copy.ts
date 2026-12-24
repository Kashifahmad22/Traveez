import type { PaymentTcs } from "@ghar/contracts";
import { formatBps } from "@/features/quotations/money";
import { formatPaiseInr } from "../money";

/**
 * FIN-007 (D-096) copy and display helpers. Every figure is the server's: these functions only format it.
 * The UI never adds TCS to a total and never derives a TCS amount.
 */
export const TCS_REGION_LABEL = "TCS on this receipt";
export const TCS_SUMMARY_LABEL = "TCS summary";
export const TCS_PROVISIONAL_TEXT = "Provisional rate, pending CA confirmation.";
export const TCS_RULE_MISSING_RECEIPT_TEXT =
  "No TCS rule for this date. Record the receipt and tell your accountant.";
export const TCS_RULE_MISSING_LEDGER_TEXT = "TCS rule missing";
export const TCS_CHECKING_TEXT = "Checking TCS for this receipt...";
export const TCS_CHECK_FAILED_TEXT =
  "Could not check TCS for this receipt. The server works it out when you record the receipt.";
export const TCS_SUMMARY_NOTE =
  "Collected on top of the amounts above. Not counted as received or outstanding.";

/** "TCS (2%)": the rate the server sent, shown as a percentage. */
export function tcsRateLabel(rateBps: number): string {
  return `TCS (${formatBps(rateBps)})`;
}

/** "Collect ₹2,000.00 TCS in addition to ₹1,00,000.00", from the server's tcsPaise and basePaise. */
export function tcsCollectSentence(tcsPaise: string, basePaise: string): string {
  return `Collect ${formatPaiseInr(tcsPaise)} TCS in addition to ${formatPaiseInr(basePaise)}.`;
}

/** Ledger text for a payment's TCS: "TCS ₹2,000.00 (2%)". */
export function tcsLedgerText(tcs: PaymentTcs): string {
  if (tcs.status === "RULE_NOT_CONFIGURED") return TCS_RULE_MISSING_LEDGER_TEXT;
  return `TCS ${formatPaiseInr(tcs.tcsPaise)} (${formatBps(tcs.rateBps)})`;
}

/** Plain count for the warning: "1 receipt without a TCS rule", "2 receipts without a TCS rule". */
export function receiptsWithoutRuleText(count: number): string {
  return `${count} ${count === 1 ? "receipt" : "receipts"} without a TCS rule`;
}
