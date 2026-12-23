import { INVOICE_STATUSES } from "@ghar/contracts";

type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  ISSUED: "Issued",
  PARTIALLY_CREDITED: "Partly credited",
  CREDITED: "Credited",
};

export const INVOICE_STATUS_FILTER_OPTIONS: readonly InvoiceStatus[] = INVOICE_STATUSES;

export const GST_COMPONENT_LABELS: Record<string, string> = {
  CGST: "CGST",
  SGST: "SGST",
  IGST: "IGST",
};

export const CREDIT_KIND_LABELS: Record<"FULL" | "PARTIAL", string> = {
  FULL: "Full balance",
  PARTIAL: "Part amount",
};

export const DRAFT_BANNER_NOTE = "Drafts are not tax invoices until your CA signs off.";
export const ESTIMATE_NOTE =
  "Estimate: the pricing rules behind this invoice are not yet approved by your CA.";
