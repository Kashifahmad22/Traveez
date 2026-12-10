import type { InstalmentState } from "@ghar/contracts";
import type { BadgeTone } from "@/components/ui/badge";

export const INSTALMENT_STATE_LABELS: Record<InstalmentState, string> = {
  UNPAID: "Unpaid",
  PARTIALLY_PAID: "Partially paid",
  PAID: "Paid",
};

export const INSTALMENT_STATE_TONES: Record<InstalmentState, BadgeTone> = {
  UNPAID: "warning",
  PARTIALLY_PAID: "info",
  PAID: "success",
};

export const DUE_FILTER_LABELS = {
  overdue: "Overdue",
  upcoming: "Upcoming",
} as const;

/** withinDays choices for the upcoming tab (the contract allows 1 to 90). */
export const WITHIN_DAYS_CHOICES = [7, 30, 90] as const;
