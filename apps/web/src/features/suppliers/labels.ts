import {
  SUPPLIER_GST_STATUSES,
  type SupplierCategory,
  type SupplierSummary,
} from "@ghar/contracts";

/** The contract exposes the status list as a const array (no named type). */
export type SupplierGstStatus = (typeof SUPPLIER_GST_STATUSES)[number];

export const CATEGORY_LABELS: Record<SupplierCategory, string> = {
  HOTEL: "Hotel",
  TRANSPORT: "Transport",
  ACTIVITY: "Activity",
  DMC: "DMC",
  GUIDE: "Guide",
  VISA: "Visa",
  INSURANCE: "Insurance",
  OTHER: "Other",
};

export const GST_STATUS_LABELS: Record<SupplierGstStatus, string> = {
  REGISTERED: "Registered",
  UNREGISTERED: "Not registered",
  UNKNOWN: "Unknown",
};

export const GST_STATUS_OPTIONS = SUPPLIER_GST_STATUSES.map((value) => ({
  value,
  label: GST_STATUS_LABELS[value],
}));

export const SUPPLIER_SORT_LABELS: Record<"name" | "-updatedAt", string> = {
  name: "Name (A–Z)",
  "-updatedAt": "Recently updated",
};

export const GST_VERIFICATION_FILTER_LABELS: Record<"UNVERIFIED" | "VERIFIED", string> = {
  UNVERIFIED: "Unverified",
  VERIFIED: "Verified",
};

export type BadgeTone = "neutral" | "success" | "warning";

/**
 * GST badge text. Only a REGISTERED supplier has a verification state; the others show their status.
 * "Verified" needs an employee's check (D-056); entered registration data is not yet checked.
 */
export function gstBadge(supplier: Pick<SupplierSummary, "gstStatus" | "gstVerification">): {
  tone: BadgeTone;
  text: string;
} {
  if (supplier.gstStatus !== "REGISTERED") {
    return { tone: "neutral", text: GST_STATUS_LABELS[supplier.gstStatus] };
  }
  if (supplier.gstVerification === "VERIFIED") return { tone: "success", text: "Verified" };
  return { tone: "warning", text: "Unverified (entered, not checked)" };
}
