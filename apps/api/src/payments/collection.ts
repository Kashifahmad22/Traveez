/**
 * Booking collection summary (FIN-001, D-079). Pure; bigint paise only. The single place the formulas
 * live (packages/contracts/src/payments.ts documents them):
 *   received    = Σ RECEIVED amounts            pending = Σ PENDING amounts (never collected)
 *   refunded    = Σ REFUND returns              reversed = Σ REVERSAL returns
 *   netReceived = received − refunded − reversed
 *   outstanding = total − netReceived, or 0 for a CANCELLED booking
 *   status      = REFUNDED (CANCELLED and refunded > 0; FIN-006 T13) | PAID (net ≥ total)
 *                 | PARTIALLY_PAID (0 < net < total) | REFUNDED (net = 0, refunded > 0) | UNPAID
 * A ledger that breaks the invariants (returns above a payment, or net above the total) throws: it can
 * only come from corrupt data, and showing a number for it would hide that.
 */
import type {
  BookingStatus,
  CollectionStatus,
  CollectionSummary,
  PaymentReturnKind,
  PaymentStatus,
} from "@ghar/contracts";

export interface LedgerPayment {
  status: PaymentStatus;
  amountPaise: bigint;
  returns: readonly { kind: PaymentReturnKind; amountPaise: bigint }[];
}

/** amount − Σ returns of one RECEIVED payment; 0 for PENDING or FAILED. */
export function refundableOf(p: LedgerPayment): bigint {
  if (p.status !== "RECEIVED") return 0n;
  const returned = p.returns.reduce((s, r) => s + r.amountPaise, 0n);
  if (returned > p.amountPaise) throw new Error("ledger invariant: returns exceed the payment");
  return p.amountPaise - returned;
}

export function collectionOf(
  totalPaise: bigint,
  bookingStatus: BookingStatus,
  payments: readonly LedgerPayment[],
): Omit<CollectionSummary, "tcs"> {
  let received = 0n;
  let pending = 0n;
  let refunded = 0n;
  let reversed = 0n;
  for (const p of payments) {
    if (p.status === "PENDING") pending += p.amountPaise;
    if (p.status !== "RECEIVED") continue;
    refundableOf(p); // invariant check
    received += p.amountPaise;
    for (const r of p.returns) {
      if (r.kind === "REFUND") refunded += r.amountPaise;
      else reversed += r.amountPaise;
    }
  }
  const net = received - refunded - reversed;
  if (net > totalPaise) throw new Error("ledger invariant: net received exceeds the booking total");
  const outstanding = bookingStatus === "CANCELLED" ? 0n : totalPaise - net;
  let status: CollectionStatus;
  if (bookingStatus === "CANCELLED" && refunded > 0n) status = "REFUNDED";
  else if (net >= totalPaise) status = "PAID";
  else if (net > 0n) status = "PARTIALLY_PAID";
  else if (refunded > 0n) status = "REFUNDED";
  else status = "UNPAID";
  return {
    totalPaise: totalPaise.toString(),
    receivedPaise: received.toString(),
    pendingPaise: pending.toString(),
    refundedPaise: refunded.toString(),
    reversedPaise: reversed.toString(),
    netReceivedPaise: net.toString(),
    outstandingPaise: outstanding.toString(),
    status,
  };
}

/**
 * Largest amount a new payment may have: total − netReceived − pending (0 when nothing is due). A new
 * payment above it would let the collection exceed the accepted total (422 `exceeds_outstanding`).
 */
export function recordableOf(totalPaise: bigint, payments: readonly LedgerPayment[]): bigint {
  const s = collectionOf(totalPaise, "CONFIRMED", payments);
  const room = totalPaise - BigInt(s.netReceivedPaise) - BigInt(s.pendingPaise);
  return room > 0n ? room : 0n;
}
