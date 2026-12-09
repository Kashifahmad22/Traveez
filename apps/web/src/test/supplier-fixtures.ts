import type { SupplierDetail, SupplierSummary } from "@ghar/contracts";

const uid = (n: number) => `01970000-0000-7000-8000-${n.toString(16).padStart(12, "0")}`;

export const SUPPLIER_HOTEL = uid(0x7001);
export const SUPPLIER_HOTEL_TWO = uid(0x7002);
export const SUPPLIER_OTHER = uid(0x7003);
export const SUPPLIER_EMPLOYEE = uid(0x11);

export const SUPPLIER_OWNER = { employeeId: SUPPLIER_EMPLOYEE, name: "Ravi Kumar" };

const AT = "2026-11-20T10:00:00.000Z";

export function supplierSummary(overrides: Partial<SupplierSummary> = {}): SupplierSummary {
  return {
    id: SUPPLIER_HOTEL,
    category: "HOTEL",
    name: "Sea View Resort",
    contactName: "Meera Nair",
    phoneE164: "+919876543210",
    city: "Goa",
    gstStatus: "REGISTERED",
    gstVerification: "UNVERIFIED",
    owner: SUPPLIER_OWNER,
    archived: false,
    updatedAt: AT,
    ...overrides,
  };
}

export function supplierDetail(overrides: Partial<SupplierDetail> = {}): SupplierDetail {
  return {
    ...supplierSummary(),
    legalName: "Sea View Resorts Pvt Ltd",
    whatsappE164: null,
    email: "sales@seaview.example.test",
    stateCode: "30",
    country: "IN",
    gstin: "07AABCU9603R1ZX",
    gstStateCode: "07",
    verifiedGstStateCode: null,
    gstVerifiedAt: null,
    gstVerifiedBy: null,
    notes: "Prefers advance payment by bank transfer.",
    departmentId: null,
    createdAt: AT,
    version: 1,
    allowedActions: ["edit", "archive", "verify_gst"],
    ...overrides,
  };
}

export function supplierPage(items: SupplierSummary[], total = items.length, page = 1) {
  return { items, page, pageSize: 25, total };
}
