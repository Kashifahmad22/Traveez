/**
 * Views of the supplier directory (SUP-1-BE). Strict wire shapes come from packages/contracts
 * (supplierSummarySchema, supplierDetailSchema); this file only maps rows to them. The directory
 * holds no rates, costs, bank or payment data, so no sensitive.* projection is needed.
 */
import type { SUPPLIER_ALLOWED_ACTIONS, SupplierDetail, SupplierSummary } from "@ghar/contracts";
import type { SupplierRow } from "./supplier-access.service";

export type SupplierAllowedAction = (typeof SUPPLIER_ALLOWED_ACTIONS)[number];

export function summaryOf(row: SupplierRow): SupplierSummary {
  return {
    id: row.id,
    category: row.category,
    name: row.name,
    contactName: row.contactName,
    phoneE164: row.phoneE164,
    city: row.city,
    gstStatus: row.gstStatus,
    gstVerification: row.gstVerification,
    owner: { employeeId: row.owner.id, name: row.owner.name },
    archived: row.archivedAt !== null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * The single-supplier view. `verifiedGstStateCode` is the registered state only while VERIFIED
 * (D-056): the only value the pricing engine's supplier-state condition may read.
 */
export function detailOf(
  row: SupplierRow,
  allowedActions: SupplierAllowedAction[],
): SupplierDetail {
  const verified = row.gstVerification === "VERIFIED";
  return {
    ...summaryOf(row),
    legalName: row.legalName,
    whatsappE164: row.whatsappE164,
    email: row.email,
    stateCode: row.stateCode,
    country: row.country,
    gstin: row.gstin,
    gstStateCode: row.gstStateCode,
    verifiedGstStateCode: verified ? row.gstStateCode : null,
    gstVerifiedAt: row.gstVerifiedAt ? row.gstVerifiedAt.toISOString() : null,
    gstVerifiedBy: row.gstVerifiedBy
      ? { employeeId: row.gstVerifiedBy.id, name: row.gstVerifiedBy.name }
      : null,
    notes: row.notes,
    departmentId: row.departmentId,
    createdAt: row.createdAt.toISOString(),
    version: row.version,
    allowedActions,
  };
}

/**
 * Actions the caller may take now. Everything is closed while the supplier is archived, except
 * restore (offered to `delete` holders only).
 */
export function allowedActionsOf(
  row: { archivedAt: Date | null },
  can: { edit: boolean; remove: boolean; approve: boolean },
): SupplierAllowedAction[] {
  const archived = row.archivedAt !== null;
  const out: SupplierAllowedAction[] = [];
  if (!archived) {
    if (can.edit) out.push("edit");
    if (can.remove) out.push("archive");
    if (can.approve) out.push("verify_gst");
  } else if (can.remove) {
    out.push("restore");
  }
  return out;
}
