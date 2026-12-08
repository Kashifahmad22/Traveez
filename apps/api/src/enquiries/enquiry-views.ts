/**
 * Views and value helpers of enquiries (CRM-4-BE, D-072). Strict wire shapes come from
 * packages/contracts/src/enquiries.ts; this file only maps rows to them. No supplier cost, rate,
 * margin or payment data exists in an enquiry, so none can be projected here.
 */
import type {
  ENQUIRY_ALLOWED_ACTIONS,
  ENQUIRY_UPDATABLE_FIELDS,
  EnquiryDetail,
  EnquiryStatus,
  EnquirySummary,
} from "@ghar/contracts";
import type { Prisma } from "../generated/prisma/client";
import type { EnquiryRow } from "./enquiry-access.service";

export const DAY_MS = 86_400_000;

export type EnquiryAllowedAction = (typeof ENQUIRY_ALLOWED_ACTIONS)[number];

/** `YYYY-MM-DD` of a DATE column (UTC midnight), or null. */
export function isoDate(d: Date | null): string | null {
  return d === null ? null : d.toISOString().slice(0, 10);
}

/** A calendar date string as the DATE column value (UTC midnight). */
export function dateOf(s: string): Date {
  return new Date(`${s}T00:00:00.000Z`);
}

/** Days from `start` to `end` (negative when the end is before the start). */
export function daysBetween(start: Date, end: Date): number {
  return Math.round((end.getTime() - start.getTime()) / DAY_MS);
}

/** The list-row include: no phone number is loaded for the list. */
export const ENQUIRY_LIST_INCLUDE = {
  customer: { select: { id: true, displayName: true, archivedAt: true } },
  owner: { select: { id: true, name: true } },
  createdBy: { select: { id: true, name: true } },
} satisfies Prisma.EnquiryInclude;

export type EnquiryListRow = Prisma.EnquiryGetPayload<{ include: typeof ENQUIRY_LIST_INCLUDE }>;

/** The fields a summary is built from (both the list row and the detail row have them). */
type SummarySource = Omit<EnquiryListRow, "createdBy">;

export function summaryOf(row: SummarySource): EnquirySummary {
  return {
    id: row.id,
    customer: { id: row.customer.id, displayName: row.customer.displayName },
    status: row.status as EnquiryStatus,
    priority: row.priority,
    destinations: [...row.destinations],
    travelStart: isoDate(row.travelStart),
    travelEnd: isoDate(row.travelEnd),
    nights: row.nights,
    adults: row.adults,
    childAges: [...row.childAges],
    infants: row.infants,
    budgetPaise: row.budgetPaise === null ? null : row.budgetPaise.toString(),
    owner: { employeeId: row.owner.id, name: row.owner.name },
    archived: row.archivedAt !== null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** The single-enquiry view. `allowedActions` is computed for the caller by the service. */
export function detailOf(row: EnquiryRow, allowedActions: EnquiryAllowedAction[]): EnquiryDetail {
  return {
    ...summaryOf(row),
    customer: {
      id: row.customer.id,
      displayName: row.customer.displayName,
      phoneE164: primaryPhone(row),
    },
    source: row.source,
    tripType: row.tripType,
    startingCity: row.startingCity,
    flexibleDates: row.flexibleDates,
    requirements: row.requirements,
    remarks: row.remarks,
    lostReason: row.lostReason,
    departmentId: row.departmentId,
    createdBy: row.createdBy ? { employeeId: row.createdBy.id, name: row.createdBy.name } : null,
    createdAt: row.createdAt.toISOString(),
    version: row.version,
    allowedActions,
  };
}

function primaryPhone(row: EnquiryRow): string {
  const primary = row.customer.phones[0];
  if (!primary) throw new Error(`customer ${row.customerId} has no primary phone`);
  return primary.phoneE164;
}

/**
 * Actions the caller may take now. Everything is closed while the enquiry OR its customer is archived;
 * restore is offered only when just the enquiry is archived.
 */
export function allowedActionsOf(
  row: { archivedAt: Date | null; customer: { archivedAt: Date | null } },
  can: { edit: boolean; remove: boolean; assign: boolean },
): EnquiryAllowedAction[] {
  const enquiryArchived = row.archivedAt !== null;
  const customerArchived = row.customer.archivedAt !== null;
  const out: EnquiryAllowedAction[] = [];
  if (!enquiryArchived && !customerArchived) {
    if (can.edit) out.push("edit", "change_status");
    if (can.remove) out.push("archive");
    if (can.assign) out.push("transfer_owner");
  }
  if (can.remove && enquiryArchived && !customerArchived) out.push("restore");
  return out;
}

/** Wire form of the stored fields the PATCH may change, for change detection and events. */
export type EditableValues = Record<(typeof ENQUIRY_UPDATABLE_FIELDS)[number], unknown>;

export function wireValues(v: {
  destinations: readonly string[];
  tripType: string;
  startingCity: string | null;
  travelStart: Date | null;
  travelEnd: Date | null;
  flexibleDates: boolean;
  nights: number | null;
  adults: number;
  childAges: readonly number[];
  infants: number;
  requirements: string | null;
  budgetPaise: bigint | null;
  source: string | null;
  priority: string;
  remarks: string | null;
}): EditableValues {
  return {
    destinations: [...v.destinations],
    tripType: v.tripType,
    startingCity: v.startingCity,
    travelStart: isoDate(v.travelStart),
    travelEnd: isoDate(v.travelEnd),
    flexibleDates: v.flexibleDates,
    nights: v.nights,
    adults: v.adults,
    childAges: [...v.childAges],
    infants: v.infants,
    requirements: v.requirements,
    budgetPaise: v.budgetPaise === null ? null : v.budgetPaise.toString(),
    source: v.source,
    priority: v.priority,
    remarks: v.remarks,
  };
}
