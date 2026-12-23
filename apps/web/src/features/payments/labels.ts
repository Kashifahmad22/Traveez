import type {
  CancellationSettlementStatus,
  CollectionStatus,
  PaymentMethod,
  PaymentReturnKind,
  PaymentStatus,
} from "@ghar/contracts";
import type { BadgeTone } from "@/components/ui/badge";

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  CASH: "Cash",
  BANK_TRANSFER: "Bank transfer",
  UPI: "UPI",
  CARD: "Card",
  CHEQUE: "Cheque",
  OTHER: "Other",
};

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  RECEIVED: "Received",
  PENDING: "Pending",
  FAILED: "Failed",
};

export const PAYMENT_STATUS_TONES: Record<PaymentStatus, BadgeTone> = {
  RECEIVED: "success",
  PENDING: "warning",
  FAILED: "danger",
};

export const COLLECTION_STATUS_LABELS: Record<CollectionStatus, string> = {
  UNPAID: "Unpaid",
  PARTIALLY_PAID: "Partially paid",
  PAID: "Paid",
  REFUNDED: "Refunded",
};

export const COLLECTION_STATUS_TONES: Record<CollectionStatus, BadgeTone> = {
  UNPAID: "warning",
  PARTIALLY_PAID: "info",
  PAID: "success",
  REFUNDED: "neutral",
};

export const RETURN_KIND_LABELS: Record<PaymentReturnKind, string> = {
  REFUND: "Refund",
  REVERSAL: "Reversal",
};

export const CANCELLATION_STATUS_LABELS: Record<CancellationSettlementStatus, string> = {
  REFUND_DUE: "Refund due",
  CHARGE_DUE: "Charge due",
  SETTLED: "Settled",
};

export const CANCELLATION_STATUS_TONES: Record<CancellationSettlementStatus, BadgeTone> = {
  REFUND_DUE: "info",
  CHARGE_DUE: "warning",
  SETTLED: "success",
};
