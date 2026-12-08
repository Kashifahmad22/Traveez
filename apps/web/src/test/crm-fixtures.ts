import type { CustomerPreferences, Interaction, Note, Traveller } from "@ghar/contracts";
import { IDS } from "./fixtures";
import { uid } from "./admin-fixtures";
import { CUSTOMER_ONE } from "./customer-fixtures";

/** Contract-valid CRM-3 records (ids are RFC 9562 v7 UUIDs, as the schemas require). */
export const TRAVELLER_ONE = uid(300);
export const TRAVELLER_TWO = uid(301);
export const NOTE_ONE = uid(310);
export const NOTE_TWO = uid(311);
export const INTERACTION_ONE = uid(320);
export const INTERACTION_TWO = uid(321);

export const ASHA = { employeeId: IDS.employee, name: "Asha Verma" };
export const RAVI = { employeeId: uid(11), name: "Ravi Kumar" };

export function traveller(overrides: Partial<Traveller> = {}): Traveller {
  return {
    id: TRAVELLER_ONE,
    customerId: CUSTOMER_ONE,
    name: "Anaya Kapoor",
    relation: "CHILD",
    dob: "2015-04-12",
    gender: "FEMALE",
    nationality: "IN",
    archived: false,
    version: 1,
    createdAt: "2026-12-02T09:00:00.000Z",
    updatedAt: "2026-12-02T09:00:00.000Z",
    allowedActions: ["edit", "archive"],
    ...overrides,
  };
}

export function preferences(overrides: Partial<CustomerPreferences> = {}): CustomerPreferences {
  return {
    customerId: CUSTOMER_ONE,
    hotelCategory: null,
    roomPreference: null,
    mealPlan: null,
    dietary: [],
    dietaryNotes: null,
    transport: null,
    interests: [],
    remarks: null,
    version: 0,
    updatedAt: null,
    updatedBy: null,
    ...overrides,
  };
}

export function interaction(overrides: Partial<Interaction> = {}): Interaction {
  return {
    id: INTERACTION_ONE,
    customerId: CUSTOMER_ONE,
    channel: "CALL",
    direction: "INBOUND",
    summary: "Asked about Goa dates for March.",
    occurredAt: "2026-12-07T06:30:00.000Z",
    employee: ASHA,
    createdAt: "2026-12-07T06:31:00.000Z",
    ...overrides,
  };
}

export function note(overrides: Partial<Note> = {}): Note {
  return {
    id: NOTE_ONE,
    customerId: CUSTOMER_ONE,
    body: "Prefers a late check-out.",
    visibility: "RECORD",
    author: ASHA,
    version: 1,
    createdAt: "2026-12-06T10:00:00.000Z",
    updatedAt: "2026-12-06T10:00:00.000Z",
    allowedActions: [],
    ...overrides,
  };
}

/** A cursor page in the shape the list endpoints return. */
export function cursorPage<T>(items: T[], nextCursor: string | null = null) {
  return { items, nextCursor };
}
