import type { EnquiryDetail, EnquirySummary, TimelineItem } from "@ghar/contracts";
import { IDS } from "./fixtures";
import { uid } from "./admin-fixtures";
import { CUSTOMER_ONE, PHONE } from "./customer-fixtures";

/** Contract-valid CRM-4 records. Ids are RFC 9562 v7 UUIDs, as the schemas require. */
export const ENQUIRY_ONE = uid(500);
export const ENQUIRY_TWO = uid(501);
export const EVENT_ONE = uid(510);
export const EVENT_TWO = uid(511);
export const EMPLOYEE_RAVI = uid(11);

export function enquirySummary(overrides: Partial<EnquirySummary> = {}): EnquirySummary {
  return {
    id: ENQUIRY_ONE,
    customer: { id: CUSTOMER_ONE, displayName: "Meera Kapoor" },
    status: "NEW",
    priority: "NORMAL",
    destinations: ["Goa"],
    travelStart: "2027-03-10",
    travelEnd: "2027-03-14",
    nights: 4,
    adults: 2,
    childAges: [7],
    infants: 0,
    budgetPaise: "12500000",
    owner: { employeeId: IDS.employee, name: "Asha Verma" },
    archived: false,
    updatedAt: "2026-12-07T08:00:00.000Z",
    ...overrides,
  };
}

export function enquiryDetail(overrides: Partial<EnquiryDetail> = {}): EnquiryDetail {
  return {
    ...enquirySummary(),
    customer: { id: CUSTOMER_ONE, displayName: "Meera Kapoor", phoneE164: PHONE },
    source: "WHATSAPP",
    tripType: "DOMESTIC",
    startingCity: "Pune",
    flexibleDates: false,
    requirements: "Beach resort, late check-out.",
    remarks: "Repeat customer.",
    lostReason: null,
    departmentId: IDS.department,
    createdBy: { employeeId: IDS.employee, name: "Asha Verma" },
    createdAt: "2026-12-05T09:00:00.000Z",
    version: 3,
    allowedActions: ["edit", "change_status", "archive", "transfer_owner"],
    ...overrides,
  };
}

/** Paged list in the contract shape (pageResultSchema). `total` is whatever the test says. */
export function enquiryPage(items: EnquirySummary[], total = items.length, page = 1) {
  return { items, page, pageSize: 25, total };
}

export function enquiryCreated(overrides: Partial<TimelineItem> = {}): TimelineItem {
  return {
    id: EVENT_ONE,
    occurredAt: "2026-12-05T09:00:00.000Z",
    actor: { employeeId: IDS.employee, name: "Asha Verma" },
    enquiryId: ENQUIRY_ONE,
    type: "enquiry.created",
    data: { enquiryId: ENQUIRY_ONE, status: "NEW" },
    ...overrides,
  } as TimelineItem;
}

export function enquiryStatusChanged(overrides: Partial<TimelineItem> = {}): TimelineItem {
  return {
    id: EVENT_TWO,
    occurredAt: "2026-12-07T10:00:00.000Z",
    actor: { employeeId: IDS.employee, name: "Asha Verma" },
    enquiryId: ENQUIRY_ONE,
    type: "enquiry.status_changed",
    data: {
      enquiryId: ENQUIRY_ONE,
      from: "NEW",
      to: "LOST",
      reason: "PRICE",
    },
    ...overrides,
  } as TimelineItem;
}

export function enquiryOwnerChanged(overrides: Partial<TimelineItem> = {}): TimelineItem {
  return {
    id: uid(512),
    occurredAt: "2026-12-07T11:00:00.000Z",
    actor: { employeeId: IDS.employee, name: "Asha Verma" },
    enquiryId: ENQUIRY_ONE,
    type: "enquiry.owner_changed",
    data: {
      enquiryId: ENQUIRY_ONE,
      from: { employeeId: IDS.employee, name: "Asha Verma" },
      to: { employeeId: EMPLOYEE_RAVI, name: "Ravi Kumar" },
    },
    ...overrides,
  } as TimelineItem;
}

export function enquiryUpdated(changedFields: string[]): TimelineItem {
  return {
    id: uid(513),
    occurredAt: "2026-12-07T12:00:00.000Z",
    actor: { employeeId: IDS.employee, name: "Asha Verma" },
    enquiryId: ENQUIRY_ONE,
    type: "enquiry.updated",
    data: { enquiryId: ENQUIRY_ONE, changedFields },
  } as TimelineItem;
}
