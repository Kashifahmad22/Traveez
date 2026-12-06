/**
 * GET /customers/lookup (orchestrator-owned; D-062). Call before creating a customer.
 * - NOT_FOUND: no customer of the caller's organisation has the number.
 * - VISIBLE: the caller's customers.view scope covers the customer: minimal details only.
 * - RESTRICTED: existence only (no id, name, phone, owner or match detail), plus whether an access
 *   request could help and the caller's own pending request. Every RESTRICTED answer is audited
 *   (probing must be detectable, EMPLOYEE_ACCESS §10). All lookups are throttled per employee.
 */
import { Inject, Injectable } from "@nestjs/common";
import type { CustomerLookupResponse } from "@ghar/contracts";
import type { Principal } from "../access/access-core";
import { AuditService } from "../audit/audit.service";
import { PrismaService } from "../db/prisma.service";
import type { Meta } from "../employees/employees.service";
import { CustomerLookupThrottle } from "../security/throttle";
import { CustomerAccessService } from "./customer-access.service";
import { PhoneRegistry } from "./phone-registry";

@Injectable()
export class CustomerLookupService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CustomerAccessService) private readonly access: CustomerAccessService,
    @Inject(PhoneRegistry) private readonly registry: PhoneRegistry,
    @Inject(CustomerLookupThrottle) private readonly throttle: CustomerLookupThrottle,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async lookup(p: Principal, phoneE164: string, meta: Meta): Promise<CustomerLookupResponse> {
    this.throttle.hit(p.employeeId, Date.now());
    const hit = await this.registry.findOwner(p.organizationId, phoneE164);
    if (!hit) return { result: "NOT_FOUND" };
    const c = await this.prisma.customer.findFirstOrThrow({
      where: { id: hit.customerId, organizationId: p.organizationId },
      include: {
        owner: { select: { id: true, name: true } },
        phones: { where: { isPrimary: true }, select: { phoneE164: true } },
      },
    });
    if (await this.access.canAccess(p, "customers.view", c)) {
      return {
        result: "VISIBLE",
        customer: {
          id: c.id,
          displayName: c.displayName,
          phoneE164: c.phones[0]?.phoneE164 ?? phoneE164,
          lifecycle: c.lifecycle,
          archived: c.archivedAt !== null,
          owner: { employeeId: c.owner.id, name: c.owner.name },
          matchedOn: hit.matchedOn,
        },
      };
    }
    const pending = await this.prisma.customerAccessRequest.findFirst({
      where: {
        organizationId: p.organizationId,
        customerId: c.id,
        requesterId: p.employeeId,
        status: "PENDING",
      },
      select: { id: true },
    });
    await this.prisma.$transaction((tx) =>
      this.audit.record(tx, {
        organizationId: p.organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        action: "CUSTOMER_LOOKUP_RESTRICTED",
        entityType: "Customer",
        entityId: c.id,
        after: { matchedOn: hit.matchedOn },
        requestId: meta.requestId,
      }),
    );
    return {
      result: "RESTRICTED",
      canRequestAccess: pending === null && this.access.viewScopeAllowsAssignment(p),
      pendingRequestId: pending?.id ?? null,
    };
  }
}
