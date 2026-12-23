import type { BookingPaymentStatus } from "@ghar/contracts";
import { Badge } from "@/components/ui/badge";
import { COLLECTION_STATUS_LABELS, COLLECTION_STATUS_TONES } from "@/features/payments/labels";

/**
 * AC-15 (D-095): the payment status of a booking, as the API sends it. Shown to everyone who sees the booking,
 * with or without finance keys. Only a label and a tone: no amount is ever in a booking view.
 * Each badge carries an accessible name ("Payment status: Paid", "Payment overdue") for screen readers; the
 * visible text is the label alone.
 */
export function PaymentStatusBadges({ paymentStatus }: { paymentStatus: BookingPaymentStatus }) {
  const label = COLLECTION_STATUS_LABELS[paymentStatus.status];
  return (
    <>
      <span role="img" aria-label={`Payment status: ${label}`} className="inline-flex">
        <Badge tone={COLLECTION_STATUS_TONES[paymentStatus.status]}>{label}</Badge>
      </span>
      {paymentStatus.overdue ? (
        <span role="img" aria-label="Payment overdue" className="inline-flex">
          <Badge tone="danger">Overdue</Badge>
        </span>
      ) : null}
    </>
  );
}
