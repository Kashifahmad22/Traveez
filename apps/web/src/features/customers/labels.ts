import type {
  CUSTOMER_LIFECYCLES,
  CUSTOMER_SOURCES,
  CUSTOMER_TYPES,
  CustomerAccessRequest,
} from "@ghar/contracts";

export type CustomerType = (typeof CUSTOMER_TYPES)[number];
export type CustomerLifecycle = (typeof CUSTOMER_LIFECYCLES)[number];
export type CustomerSource = (typeof CUSTOMER_SOURCES)[number];

/** Display copy for contract enums. Keys come from the contract, so a new value fails to typecheck. */
export const TYPE_LABELS: Record<CustomerType, string> = {
  INDIVIDUAL: "Individual",
  CORPORATE: "Corporate",
};

export const LIFECYCLE_LABELS: Record<CustomerLifecycle, string> = {
  PROSPECT: "Prospect",
  ACTIVE: "Active",
  INACTIVE: "Inactive",
};

export const SOURCE_LABELS: Record<CustomerSource, string> = {
  WALK_IN: "Walk-in",
  PHONE_CALL: "Phone call",
  WHATSAPP: "WhatsApp",
  WEBSITE: "Website",
  REFERRAL: "Referral",
  SOCIAL_MEDIA: "Social media",
  REPEAT: "Repeat customer",
  OTHER: "Other",
};

export const REQUEST_STATUS_LABELS: Record<CustomerAccessRequest["status"], string> = {
  PENDING: "Pending",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  CANCELLED: "Cancelled",
};

export const SORT_LABELS: Record<string, string> = {
  "-updatedAt": "Recently updated",
  "-createdAt": "Newest first",
  createdAt: "Oldest first",
  displayName: "Name (A to Z)",
  "-displayName": "Name (Z to A)",
  updatedAt: "Least recently updated",
};

/**
 * Displays an E.164 number as "+91 98765 43210" for Indian numbers, or as stored for others. Display
 * only: the stored and submitted form is always E.164.
 */
export function displayPhone(e164: string): string {
  const match = /^\+91([1-9][0-9]{9})$/.exec(e164);
  const digits = match?.[1];
  return digits ? `+91 ${digits.slice(0, 5)} ${digits.slice(5)}` : e164;
}
