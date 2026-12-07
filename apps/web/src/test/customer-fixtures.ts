import type {
  OwnerCandidate,
  CustomerAccessRequest,
  CustomerAccessRequestReview,
  CustomerDetail,
  CustomerSummary,
} from "@ghar/contracts";
import { IDS } from "./fixtures";
import { RIYA_ID, uid } from "./admin-fixtures";

/** Valid RFC 9562 v7 ids for customers and requests (the contract schemas check the nibbles). */
export const CUSTOMER_ONE = uid(200);
export const CUSTOMER_TWO = uid(201);
export const REQUEST_ID = uid(210);
export const PHONE = "+919876543210";

export function customerSummary(overrides: Partial<CustomerSummary> = {}): CustomerSummary {
  return {
    id: CUSTOMER_ONE,
    type: "INDIVIDUAL",
    displayName: "Meera Kapoor",
    phoneE164: PHONE,
    email: null,
    city: "Pune",
    lifecycle: "PROSPECT",
    owner: { employeeId: IDS.employee, name: "Asha Verma" },
    departmentId: IDS.department,
    tags: [],
    archived: false,
    updatedAt: "2026-12-05T08:30:00.000Z",
    ...overrides,
  };
}

export function customerDetail(overrides: Partial<CustomerDetail> = {}): CustomerDetail {
  return {
    ...customerSummary(),
    alternatePhones: [],
    stateCode: null,
    country: "IN",
    gstin: null,
    source: "WALK_IN",
    createdAt: "2026-12-01T09:00:00.000Z",
    createdBy: { employeeId: IDS.employee, name: "Asha Verma" },
    version: 1,
    allowedActions: ["edit", "archive", "transfer_owner"],
    ...overrides,
  };
}

export function accessRequest(
  overrides: Partial<CustomerAccessRequest> = {},
): CustomerAccessRequest {
  return {
    id: REQUEST_ID,
    status: "PENDING",
    phoneE164: PHONE,
    reason: "Client asked me to handle the Goa booking.",
    createdAt: "2026-12-05T08:00:00.000Z",
    decidedAt: null,
    decisionNote: null,
    customerId: null,
    ...overrides,
  };
}

export function accessReview(
  overrides: Partial<CustomerAccessRequestReview> = {},
): CustomerAccessRequestReview {
  return {
    id: REQUEST_ID,
    status: "PENDING",
    reason: "Client asked me to handle the Goa booking.",
    createdAt: "2026-12-05T08:00:00.000Z",
    requester: { employeeId: RIYA_ID, name: "Riya Sharma" },
    customer: {
      id: CUSTOMER_ONE,
      displayName: "Meera Kapoor",
      phoneE164: PHONE,
      owner: { employeeId: IDS.employee, name: "Asha Verma" },
    },
    decidedAt: null,
    decidedBy: null,
    decisionNote: null,
    ...overrides,
  };
}

/** Paged response in the contract shape (pageResultSchema). `total` is whatever the test says. */
export function customerPage<T>(items: T[], total = items.length, page = 1) {
  return { items, page, pageSize: 25, total };
}

export const NO_CUSTOMERS_PAGE = customerPage<CustomerSummary>([]);

/** An eligible owner as the candidate endpoints return it (ownerCandidateSchema: exactly three keys). */
export function ownerCandidate(overrides: Partial<OwnerCandidate> = {}): OwnerCandidate {
  return { employeeId: RIYA_ID, name: "Riya Sharma", departmentName: "Sales", ...overrides };
}
