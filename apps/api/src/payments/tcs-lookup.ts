/**
 * FIN-007-BE: the database side of the receipt TCS (D-096). Applicability comes from the booking's accepted
 * quotation version (its stored TCS notice, COLLECTED_ON_RECEIPT, fixed at acceptance); the rule comes from the
 * receipt date through the pricing-data lookup (`tcsRuleOn`, shared with the quotation engine). Pure figures are in
 * ./tcs. Reads only; the caller writes the frozen columns in its own transaction.
 */
import type { Tx } from "../db/prisma.service";
import { PricingError } from "../pricing/engine";
import { tcsRuleOn } from "../pricing-data/resolver.service";
import { decodeStoredEngine } from "../quotations/quotation-pricing";
import { type FrozenTcs, computeTcs } from "./tcs";

type TcsDb = Pick<Tx, "quotationVersion" | "taxRule">;

/** Calendar date (YYYY-MM-DD) as the UTC midnight Date a DATE column stores. */
const dayOf = (iso: string): Date => new Date(`${iso}T00:00:00.000Z`);

/** Whether the booking's accepted version collects TCS on receipt (fixed at acceptance). */
export async function bookingCollectsTcs(
  db: Pick<Tx, "quotationVersion">,
  organizationId: string,
  quotationVersionId: string,
): Promise<boolean> {
  const version = await db.quotationVersion.findFirst({
    where: { id: quotationVersionId, organizationId },
    select: { engineResult: true },
  });
  if (!version || version.engineResult === null) return false;
  return decodeStoredEngine(version.engineResult).tcs.status === "COLLECTED_ON_RECEIPT";
}

/**
 * The TCS of a receipt of `amountPaise` received on `receivedOn`, for a booking of the given accepted version.
 * `applicable` is the booking's fixed flag; `frozen` is null when not applicable. The rule is the one effective on
 * the receipt date. Two rules on one date are not guessed: the receipt gets RULE_NOT_CONFIGURED, and staff follow up.
 */
export async function receiptTcs(
  db: TcsDb,
  organizationId: string,
  quotationVersionId: string,
  amountPaise: bigint,
  receivedOn: string,
): Promise<{ applicable: boolean; frozen: FrozenTcs | null }> {
  if (!(await bookingCollectsTcs(db, organizationId, quotationVersionId))) {
    return { applicable: false, frozen: null };
  }
  let rule: Awaited<ReturnType<typeof tcsRuleOn>> = null;
  try {
    rule = await tcsRuleOn(db, organizationId, dayOf(receivedOn));
  } catch (e: unknown) {
    if (!(e instanceof PricingError)) throw e;
  }
  const frozen = computeTcs(
    amountPaise,
    rule === null ? null : { code: rule.code, rateBps: rule.rateBps, status: rule.status },
  );
  return { applicable: true, frozen };
}
