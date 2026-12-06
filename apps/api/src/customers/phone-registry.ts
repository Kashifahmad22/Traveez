/**
 * Phone deduplication (orchestrator-owned; D-061, D-062). A number belongs to at most one customer
 * per organisation, as primary or alternate, archived customers included.
 *
 * `assertFree` gives the friendly 409 before a write; the unique index
 * CustomerPhone(organizationId, phoneE164) is the final arbiter for concurrent writes: callers that
 * catch `isPhoneUniqueViolation` after their transaction rolled back call `assertFree` again to
 * build the same 409. The 409 never names the other customer; `existingId` appears only when the
 * caller may view it (customers.view scope).
 *
 * A 409 reveals that a number belongs to some customer, so create and phone changes are probes too
 * (D-066): `chargeProbe` takes one unit of the shared per-employee lookup budget per number whose
 * holder the request would reveal, and `assertFree` writes CUSTOMER_LOOKUP_RESTRICTED for every
 * conflicting customer the caller cannot view (committed before the 409 is thrown), on the pre-check
 * and on the re-check after a lost race alike.
 */
import { Inject, Injectable } from "@nestjs/common";
import type { FieldError } from "@ghar/contracts";
import type { Principal } from "../access/access-core";
import { DuplicateRecordException } from "../access/exceptions";
import { AuditService } from "../audit/audit.service";
import { PrismaService, type Tx } from "../db/prisma.service";
import { CustomerLookupThrottle } from "../security/throttle";
import { CustomerAccessService } from "./customer-access.service";

/** Which customer write revealed a restricted holder (audit `after.source`). */
export type ProbeSource = "create" | "update";
export interface ProbeContext {
  source: ProbeSource;
  meta: { ip?: string | undefined; requestId?: string | undefined };
  /** The customer being updated: its own numbers are not conflicts. */
  exceptCustomerId?: string;
}

export const PHONE_IN_USE_MESSAGE = "This number already belongs to a customer";

@Injectable()
export class PhoneRegistry {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CustomerAccessService) private readonly access: CustomerAccessService,
    @Inject(CustomerLookupThrottle) private readonly throttle: CustomerLookupThrottle,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /**
   * D-066: takes one unit of the employee's probing budget per distinct number whose holder this
   * request would reveal (create: all numbers; update: numbers new to the customer). All or
   * nothing; 429 before any check when the budget cannot cover the request.
   */
  chargeProbe(p: Principal, numbers: readonly string[]): void {
    this.throttle.take(p.employeeId, Date.now(), new Set(numbers).size);
  }

  /** Which customer of the organisation holds this E.164 number, if any. */
  async findOwner(
    organizationId: string,
    e164: string,
  ): Promise<{ customerId: string; matchedOn: "PRIMARY" | "ALTERNATE" } | null> {
    const row = await this.prisma.customerPhone.findUnique({
      where: { organizationId_phoneE164: { organizationId, phoneE164: e164 } },
      select: { customerId: true, isPrimary: true },
    });
    if (!row) return null;
    return { customerId: row.customerId, matchedOn: row.isPrimary ? "PRIMARY" : "ALTERNATE" };
  }

  /**
   * Throws 409 DUPLICATE_RECORD if any number is held by a customer other than
   * `ctx.exceptCustomerId`. `phones` carry the request path of each number (`phone`,
   * `alternatePhones.N`). Before throwing, audits every conflicting customer outside the caller's
   * customers.view scope (one row per customer, all in one transaction).
   */
  async assertFree(
    p: Principal,
    phones: readonly { path: string; e164: string }[],
    ctx: ProbeContext,
  ): Promise<void> {
    const exceptCustomerId = ctx.exceptCustomerId;
    if (phones.length === 0) return;
    const taken = await this.prisma.customerPhone.findMany({
      where: {
        organizationId: p.organizationId,
        phoneE164: { in: phones.map((x) => x.e164) },
        ...(exceptCustomerId !== undefined ? { customerId: { not: exceptCustomerId } } : {}),
      },
      select: {
        phoneE164: true,
        isPrimary: true,
        customer: {
          select: {
            id: true,
            organizationId: true,
            ownerId: true,
            createdById: true,
            departmentId: true,
          },
        },
      },
    });
    if (taken.length === 0) return;
    const takenNumbers = new Set(taken.map((t) => t.phoneE164));
    const fieldErrors: FieldError[] = phones
      .filter((x) => takenNumbers.has(x.e164))
      .map((x) => ({ path: x.path, code: "phone_in_use", message: PHONE_IN_USE_MESSAGE }));
    const owners = new Map<
      string,
      { customer: (typeof taken)[number]["customer"]; primary: boolean; numbers: number }
    >();
    for (const t of taken) {
      const o = owners.get(t.customer.id) ?? { customer: t.customer, primary: false, numbers: 0 };
      o.primary ||= t.isPrimary === true;
      o.numbers += 1;
      owners.set(t.customer.id, o);
    }
    const visible = new Set<string>();
    for (const [id, o] of owners)
      if (await this.access.canAccess(p, "customers.view", o.customer)) visible.add(id);

    const restricted = [...owners.values()].filter((o) => !visible.has(o.customer.id));
    if (restricted.length > 0) {
      await this.prisma.$transaction(async (tx) => {
        for (const o of restricted)
          await this.audit.record(tx, {
            organizationId: p.organizationId,
            actorUserId: p.userId,
            actorIp: ctx.meta.ip,
            requestId: ctx.meta.requestId,
            action: "CUSTOMER_LOOKUP_RESTRICTED",
            entityType: "Customer",
            entityId: o.customer.id,
            after: {
              source: ctx.source,
              matchedOn: o.primary ? "PRIMARY" : "ALTERNATE",
              numbers: o.numbers,
            },
          });
      });
    }
    const only = owners.size === 1 ? [...owners.keys()][0] : undefined;
    const existingId = only !== undefined && visible.has(only) ? only : undefined;
    throw new DuplicateRecordException(fieldErrors, existingId);
  }

  /** Replaces all numbers of a customer inside the caller's transaction. */
  async replace(
    tx: Tx,
    organizationId: string,
    customerId: string,
    primary: string,
    alternates: readonly string[],
  ): Promise<void> {
    await tx.customerPhone.deleteMany({ where: { organizationId, customerId } });
    await tx.customerPhone.createMany({
      data: [
        { organizationId, customerId, phoneE164: primary, isPrimary: true, position: 0 },
        ...alternates.map((phoneE164, i) => ({
          organizationId,
          customerId,
          phoneE164,
          isPrimary: null,
          position: i + 1,
        })),
      ],
    });
  }
}

/** True for a unique violation on CustomerPhone (a concurrent write took one of the numbers). */
export function isPhoneUniqueViolation(e: unknown): boolean {
  if (typeof e !== "object" || e === null) return false;
  const err = e as { code?: unknown; meta?: { modelName?: unknown }; message?: unknown };
  if (err.code !== "P2002") return false;
  return (
    err.meta?.modelName === "CustomerPhone" ||
    (typeof err.message === "string" && err.message.includes("CustomerPhone"))
  );
}
