/**
 * Phone deduplication (orchestrator-owned; D-061, D-062). A number belongs to at most one customer
 * per organisation, as primary or alternate, archived customers included.
 *
 * `assertFree` gives the friendly 409 before a write; the unique index
 * CustomerPhone(organizationId, phoneE164) is the final arbiter for concurrent writes: callers that
 * catch `isPhoneUniqueViolation` after their transaction rolled back call `assertFree` again to
 * build the same 409. The 409 never names the other customer; `existingId` appears only when the
 * caller may view it (customers.view scope).
 */
import { Inject, Injectable } from "@nestjs/common";
import type { FieldError } from "@ghar/contracts";
import type { Principal } from "../access/access-core";
import { DuplicateRecordException } from "../access/exceptions";
import { PrismaService, type Tx } from "../db/prisma.service";
import { CustomerAccessService } from "./customer-access.service";

export const PHONE_IN_USE_MESSAGE = "This number already belongs to a customer";

@Injectable()
export class PhoneRegistry {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CustomerAccessService) private readonly access: CustomerAccessService,
  ) {}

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
   * Throws 409 DUPLICATE_RECORD if any number is held by a customer other than `exceptCustomerId`.
   * `phones` carry the request path of each number (`phone`, `alternatePhones.N`).
   */
  async assertFree(
    p: Principal,
    phones: readonly { path: string; e164: string }[],
    exceptCustomerId?: string,
  ): Promise<void> {
    if (phones.length === 0) return;
    const taken = await this.prisma.customerPhone.findMany({
      where: {
        organizationId: p.organizationId,
        phoneE164: { in: phones.map((x) => x.e164) },
        ...(exceptCustomerId !== undefined ? { customerId: { not: exceptCustomerId } } : {}),
      },
      select: {
        phoneE164: true,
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
    const owners = new Map(taken.map((t) => [t.customer.id, t.customer]));
    const only = owners.size === 1 ? [...owners.values()][0] : undefined;
    const existingId =
      only !== undefined && (await this.access.canAccess(p, "customers.view", only))
        ? only.id
        : undefined;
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
