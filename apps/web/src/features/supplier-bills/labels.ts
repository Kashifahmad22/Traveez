import type { SupplierBillStatus } from "@ghar/contracts";
import type { BadgeTone } from "@/components/ui/badge";

export const BILL_STATUS_LABELS: Record<SupplierBillStatus, string> = {
  UNPAID: "Unpaid",
  PARTIALLY_PAID: "Partly paid",
  PAID: "Paid",
  CANCELLED: "Cancelled",
};

export const BILL_STATUS_TONES: Record<SupplierBillStatus, BadgeTone> = {
  UNPAID: "warning",
  PARTIALLY_PAID: "info",
  PAID: "success",
  CANCELLED: "neutral",
};

export const BILL_STATUS_FILTER_OPTIONS: readonly SupplierBillStatus[] = [
  "UNPAID",
  "PARTIALLY_PAID",
  "PAID",
  "CANCELLED",
];
