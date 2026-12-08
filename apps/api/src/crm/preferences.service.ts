/**
 * The typed preference set of a customer (CRM-3-BE, D-070 (5)). GET needs customers.view, PUT
 * customers.edit, both within the record scope. PUT replaces the set; a PUT that changes nothing
 * writes nothing (no version bump, no audit row, no ActivityEvent). The event carries the changed
 * section NAMES only.
 */
import { Inject, Injectable } from "@nestjs/common";
import {
  PREFERENCE_SECTIONS,
  type CustomerPreferences,
  type PreferenceSection,
  type PutCustomerPreferencesRequest,
} from "@ghar/contracts";
import type { Principal } from "../access/access-core";
import { VersionConflictException } from "../access/exceptions";
import { ActivityWriter } from "../activity/activity-writer";
import { AuditService } from "../audit/audit.service";
import { CustomerAccessService } from "../customers/customer-access.service";
import { PrismaService } from "../db/prisma.service";
import type { CustomerPreferences as PrefRow, Employee } from "../generated/prisma/client";
import { lockCustomerActive, scopedCustomer, type CrmMeta } from "./crm-common";

type WithUpdater = PrefRow & { updatedBy: Pick<Employee, "id" | "name"> };

/** The stored values of the set (lists compared as sets, scalars as values). */
type PrefValues = Pick<
  PutCustomerPreferencesRequest,
  | "hotelCategory"
  | "roomPreference"
  | "mealPlan"
  | "dietary"
  | "dietaryNotes"
  | "transport"
  | "interests"
  | "remarks"
>;

const EMPTY_VALUES: PrefValues = {
  hotelCategory: null,
  roomPreference: null,
  mealPlan: null,
  dietary: [],
  dietaryNotes: null,
  transport: null,
  interests: [],
  remarks: null,
};

const UPDATER_INCLUDE = { updatedBy: { select: { id: true, name: true } } } as const;

/** Strict view (customerPreferencesSchema). Before the first save: empty, version 0. */
export function preferencesView(customerId: string, row: WithUpdater | null): CustomerPreferences {
  if (row === null) {
    return {
      customerId,
      ...EMPTY_VALUES,
      version: 0,
      updatedAt: null,
      updatedBy: null,
    };
  }
  return {
    customerId: row.customerId,
    hotelCategory: row.hotelCategory,
    roomPreference: row.roomPreference,
    mealPlan: row.mealPlan,
    dietary: [...row.dietary],
    dietaryNotes: row.dietaryNotes,
    transport: row.transport,
    interests: [...row.interests],
    remarks: row.remarks,
    version: row.version,
    updatedAt: row.updatedAt.toISOString(),
    updatedBy: { employeeId: row.updatedBy.id, name: row.updatedBy.name },
  };
}

/** Same set of values, regardless of list order (an order-only change is not a change). */
function sameValue(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((x) => b.includes(x));
  }
  return a === b;
}

/** The sections whose value differs between the stored set and the requested one. */
export function changedSections(stored: PrefValues, next: PrefValues): PreferenceSection[] {
  return PREFERENCE_SECTIONS.filter((k) => !sameValue(stored[k], next[k]));
}

@Injectable()
export class PreferencesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CustomerAccessService) private readonly access: CustomerAccessService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ActivityWriter) private readonly activity: ActivityWriter,
  ) {}

  async get(p: Principal, customerId: string): Promise<CustomerPreferences> {
    const cust = await scopedCustomer(this.access, p, customerId);
    const row = await this.prisma.customerPreferences.findFirst({
      where: { organizationId: p.organizationId, customerId: cust.id },
      include: UPDATER_INCLUDE,
    });
    return preferencesView(cust.id, row);
  }

  async put(
    p: Principal,
    customerId: string,
    b: PutCustomerPreferencesRequest,
    meta: CrmMeta,
  ): Promise<CustomerPreferences> {
    const cust = await scopedCustomer(this.access, p, customerId, "customers.edit");
    const next: PrefValues = {
      hotelCategory: b.hotelCategory,
      roomPreference: b.roomPreference,
      mealPlan: b.mealPlan,
      dietary: [...b.dietary],
      dietaryNotes: b.dietaryNotes,
      transport: b.transport,
      interests: [...b.interests],
      remarks: b.remarks,
    };

    return this.prisma.$transaction(async (tx) => {
      await lockCustomerActive(tx, p.organizationId, cust.id);
      const cur = await tx.customerPreferences.findFirst({
        where: { organizationId: p.organizationId, customerId: cust.id },
        include: UPDATER_INCLUDE,
      });
      const curVersion = cur?.version ?? 0;
      if (b.expectedVersion !== curVersion) throw new VersionConflictException(String(curVersion));

      const changed = changedSections(cur === null ? EMPTY_VALUES : cur, next);
      if (changed.length === 0) return preferencesView(cust.id, cur);

      let row: WithUpdater;
      if (cur === null) {
        row = await tx.customerPreferences.create({
          data: {
            organizationId: p.organizationId,
            customerId: cust.id,
            ...next,
            version: 1,
            updatedById: p.employeeId,
          },
          include: UPDATER_INCLUDE,
        });
      } else {
        const res = await tx.customerPreferences.updateMany({
          where: { id: cur.id, organizationId: p.organizationId, version: cur.version },
          data: { ...next, version: { increment: 1 }, updatedById: p.employeeId },
        });
        if (res.count === 0) {
          const latest = await tx.customerPreferences.findFirstOrThrow({
            where: { id: cur.id, organizationId: p.organizationId },
            select: { version: true },
          });
          throw new VersionConflictException(String(latest.version));
        }
        row = await tx.customerPreferences.findUniqueOrThrow({
          where: { id: cur.id },
          include: UPDATER_INCLUDE,
        });
      }

      await this.audit.record(tx, {
        organizationId: p.organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "CUSTOMER_PREFERENCES_UPDATED",
        entityType: "CustomerPreferences",
        entityId: row.id,
        after: { customerId: cust.id, changedFields: changed },
      });
      await this.activity.record(tx, {
        organizationId: p.organizationId,
        customerId: cust.id,
        actorId: p.employeeId,
        type: "customer.preferences_updated",
        payload: { changedSections: changed },
      });
      return preferencesView(cust.id, row);
    });
  }
}
