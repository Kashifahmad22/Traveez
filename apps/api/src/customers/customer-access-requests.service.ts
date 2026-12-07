/**
 * Customer access requests (orchestrator-owned; D-063): "customer exists, owned by another team
 * member → request access".
 *
 * Requester (customers.create): asks by the phone number they already know; sees status only, and
 * the customer id once approved. Needs customers.view at scope `assigned` or wider, because an
 * assignment never widens `own`. Requests and lookups share one throttle budget (D-062).
 * Reviewers (customers.assign): the organisation owner and employees whose customers.assign scope
 * covers the customer. A non-owner never decides their own request. Reviewers outside the
 * customer's scope, foreign and missing ids: 404.
 * Approval creates (or reuses) a SECONDARY ResourceAssignment(CUSTOMER) through the regular
 * assignment rules (D-049/D-050) in the same transaction as the decision; never ownership.
 */
import { ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { CUSTOMER_ACCESS_REQUEST_STATUSES } from "@ghar/contracts";
import { scopeRank } from "@ghar/contracts";
import type { Principal } from "../access/access-core";
import { BusinessRuleException, InvalidInputException } from "../access/exceptions";
import { AssignmentsService } from "../assignments/assignments.service";
import { ActivityWriter } from "../activity/activity-writer";
import { AuditService } from "../audit/audit.service";
import { PrismaService, type Tx } from "../db/prisma.service";
import type { Meta } from "../employees/employees.service";
import type { Prisma } from "../generated/prisma/client";
import { CustomerLookupThrottle } from "../security/throttle";
import { CustomerAccessService } from "./customer-access.service";
import { PhoneRegistry } from "./phone-registry";

const NOT_PENDING = [
  { path: "", code: "not_pending", message: "This request has already been decided or cancelled" },
];
const SCOPE_INSUFFICIENT = [
  {
    path: "",
    code: "requester_scope_insufficient",
    message:
      "Shared access cannot be granted: the requester needs customer view access at 'assigned' scope or wider",
  },
];

const REVIEW_INCLUDE = {
  requester: { select: { id: true, name: true } },
  decidedBy: { select: { id: true, name: true } },
  customer: {
    select: {
      id: true,
      displayName: true,
      owner: { select: { id: true, name: true } },
      phones: { where: { isPrimary: true }, select: { phoneE164: true } },
    },
  },
} satisfies Prisma.CustomerAccessRequestInclude;
type ReviewRow = Prisma.CustomerAccessRequestGetPayload<{ include: typeof REVIEW_INCLUDE }>;

type RequestRow = Prisma.CustomerAccessRequestGetPayload<object>;

type CustomerAccessRequestStatus = (typeof CUSTOMER_ACCESS_REQUEST_STATUSES)[number];

interface ListQuery {
  page: number;
  pageSize: number;
  status?: CustomerAccessRequestStatus | undefined;
}

@Injectable()
export class CustomerAccessRequestsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CustomerAccessService) private readonly access: CustomerAccessService,
    @Inject(PhoneRegistry) private readonly registry: PhoneRegistry,
    @Inject(CustomerLookupThrottle) private readonly throttle: CustomerLookupThrottle,
    @Inject(AssignmentsService) private readonly assignments: AssignmentsService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ActivityWriter) private readonly activity: ActivityWriter,
  ) {}

  // ---- Requester ------------------------------------------------------------------------

  async create(p: Principal, input: { phone: string; reason: string }, meta: Meta) {
    this.throttle.hit(p.employeeId, Date.now());
    const hit = await this.registry.findOwner(p.organizationId, input.phone);
    if (!hit)
      throw new InvalidInputException([
        { path: "phone", code: "customer_not_found", message: "No customer has this number" },
      ]);
    const c = await this.prisma.customer.findFirstOrThrow({
      where: { id: hit.customerId, organizationId: p.organizationId },
    });
    if (await this.access.canAccess(p, "customers.view", c))
      throw new InvalidInputException([
        { path: "phone", code: "already_visible", message: "You can already see this customer" },
      ]);
    if (!this.access.viewScopeAllowsAssignment(p))
      throw new BusinessRuleException(SCOPE_INSUFFICIENT);

    const existing = await this.pendingOf(p, c.id);
    if (existing) return this.requesterView(existing);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const r = await tx.customerAccessRequest.create({
          data: {
            organizationId: p.organizationId,
            customerId: c.id,
            requesterId: p.employeeId,
            phoneE164: input.phone,
            reason: input.reason,
          },
        });
        await this.record(
          tx,
          p,
          meta,
          "CUSTOMER_ACCESS_REQUESTED",
          r.id,
          undefined,
          {
            customerId: c.id,
            phoneE164: input.phone,
            status: "PENDING",
          },
          input.reason,
        );
        await this.event(tx, p, "customer.access_requested", r);
        return r;
      });
      return this.requesterView(row);
    } catch (e) {
      // A concurrent identical request won the unique (customerId, requesterId, isPending) index.
      const raced = await this.pendingOf(p, c.id);
      if (raced) return this.requesterView(raced);
      throw e;
    }
  }

  async mine(p: Principal, q: ListQuery) {
    const where: Prisma.CustomerAccessRequestWhereInput = {
      organizationId: p.organizationId,
      requesterId: p.employeeId,
      ...(q.status ? { status: q.status } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.customerAccessRequest.count({ where }),
      this.prisma.customerAccessRequest.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return {
      items: rows.map((r) => this.requesterView(r)),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  async cancel(p: Principal, id: string, meta: Meta) {
    const r = await this.prisma.customerAccessRequest.findFirst({
      where: { id, organizationId: p.organizationId, requesterId: p.employeeId },
    });
    if (!r) throw new NotFoundException();
    if (r.status !== "PENDING") throw new BusinessRuleException(NOT_PENDING);
    const row = await this.prisma.$transaction(async (tx) => {
      await this.decide(tx, r.id, { status: "CANCELLED", decidedAt: new Date() });
      await this.record(
        tx,
        p,
        meta,
        "CUSTOMER_ACCESS_CANCELLED",
        r.id,
        { status: "PENDING" },
        {
          status: "CANCELLED",
        },
      );
      await this.event(tx, p, "customer.access_cancelled", r);
      return tx.customerAccessRequest.findUniqueOrThrow({ where: { id: r.id } });
    });
    return this.requesterView(row);
  }

  // ---- Reviewer ----------------------------------------------------------------------------

  async queue(p: Principal, q: ListQuery) {
    const where: Prisma.CustomerAccessRequestWhereInput = {
      organizationId: p.organizationId,
      status: q.status ?? "PENDING",
      customer: { is: await this.access.listWhere(p, "customers.assign") },
      ...(p.isOwner ? {} : { requesterId: { not: p.employeeId } }),
    };
    const [total, rows] = await Promise.all([
      this.prisma.customerAccessRequest.count({ where }),
      this.prisma.customerAccessRequest.findMany({
        where,
        include: REVIEW_INCLUDE,
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return {
      items: rows.map((r) => this.reviewView(r)),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  async approve(p: Principal, id: string, note: string | undefined, meta: Meta) {
    const r = await this.loadForDecision(p, id);
    if (!(await this.requesterCanBeGranted(p.organizationId, r.requesterId)))
      throw new BusinessRuleException(SCOPE_INSUFFICIENT);

    const input = {
      resourceType: "CUSTOMER" as const,
      resourceId: r.customerId,
      employeeId: r.requesterId,
      role: "SECONDARY" as const,
      reason: `Access request approved${note ? `: ${note}` : ""}`,
    };
    const active = await this.prisma.resourceAssignment.findFirst({
      where: {
        organizationId: p.organizationId,
        resourceType: "CUSTOMER",
        resourceId: r.customerId,
        employeeId: r.requesterId,
        unassignedAt: null,
      },
      select: { id: true },
    });
    // D-049/D-050 rules (assignee holds customers.view, reach, customer in the reviewer's scope).
    if (!active) await this.assignments.prepare(p, input);

    await this.prisma.$transaction(async (tx) => {
      const assignmentId = active?.id ?? (await this.assignments.insert(tx, p, input, meta));
      await this.decide(tx, r.id, {
        status: "APPROVED",
        decidedAt: new Date(),
        decidedById: p.employeeId,
        decisionNote: note ?? null,
        assignmentId,
      });
      await this.record(
        tx,
        p,
        meta,
        "CUSTOMER_ACCESS_APPROVED",
        r.id,
        { status: "PENDING" },
        {
          status: "APPROVED",
          customerId: r.customerId,
          requesterId: r.requesterId,
          assignmentId,
        },
        note,
      );
      await this.event(tx, p, "customer.access_approved", r);
    });
    return this.reviewView(await this.loadReview(r.id));
  }

  async reject(p: Principal, id: string, note: string, meta: Meta) {
    const r = await this.loadForDecision(p, id);
    await this.prisma.$transaction(async (tx) => {
      await this.decide(tx, r.id, {
        status: "REJECTED",
        decidedAt: new Date(),
        decidedById: p.employeeId,
        decisionNote: note,
      });
      await this.record(
        tx,
        p,
        meta,
        "CUSTOMER_ACCESS_REJECTED",
        r.id,
        { status: "PENDING" },
        {
          status: "REJECTED",
          customerId: r.customerId,
          requesterId: r.requesterId,
        },
        note,
      );
      await this.event(tx, p, "customer.access_rejected", r);
    });
    return this.reviewView(await this.loadReview(r.id));
  }

  // ---- Internals -----------------------------------------------------------------------------

  private pendingOf(p: Principal, customerId: string) {
    return this.prisma.customerAccessRequest.findFirst({
      where: {
        organizationId: p.organizationId,
        customerId,
        requesterId: p.employeeId,
        status: "PENDING",
      },
    });
  }

  /** 404 unless the customer is in the reviewer's customers.assign scope; 403 for own requests. */
  private async loadForDecision(p: Principal, id: string) {
    const r = await this.prisma.customerAccessRequest.findFirst({
      where: { id, organizationId: p.organizationId },
      include: {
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
    if (!r || !(await this.access.canAccess(p, "customers.assign", r.customer)))
      throw new NotFoundException();
    if (r.requesterId === p.employeeId && !p.isOwner) throw new ForbiddenException();
    if (r.status !== "PENDING") throw new BusinessRuleException(NOT_PENDING);
    return r;
  }

  /**
   * Re-reads the requester from the database (their grants may have changed since they asked):
   * ACTIVE, and customers.view at scope `assigned` or wider.
   */
  private async requesterCanBeGranted(organizationId: string, employeeId: string) {
    const e = await this.prisma.employee.findFirst({
      where: { id: employeeId, organizationId },
      include: {
        user: { select: { status: true } },
        permissions: { where: { module: "customers", action: "view" }, select: { scope: true } },
      },
    });
    const scope = e?.permissions[0]?.scope;
    return (
      e !== null &&
      e.user.status === "ACTIVE" &&
      scope !== undefined &&
      scopeRank(scope) >= scopeRank("assigned")
    );
  }

  /** Moves a PENDING request to a final state; a concurrent decision makes this a 422. */
  private async decide(
    tx: Tx,
    id: string,
    data: {
      status: "APPROVED" | "REJECTED" | "CANCELLED";
      decidedAt: Date;
      decidedById?: string;
      decisionNote?: string | null;
      assignmentId?: string;
    },
  ) {
    const res = await tx.customerAccessRequest.updateMany({
      where: { id, status: "PENDING" },
      data: { ...data, isPending: null },
    });
    if (res.count !== 1) throw new BusinessRuleException(NOT_PENDING);
  }

  private loadReview(id: string) {
    return this.prisma.customerAccessRequest.findUniqueOrThrow({
      where: { id },
      include: REVIEW_INCLUDE,
    });
  }

  /** The customer's timeline event for this request (ids only: never the phone or the reason). */
  private event(
    tx: Tx,
    p: Principal,
    type:
      | "customer.access_requested"
      | "customer.access_approved"
      | "customer.access_rejected"
      | "customer.access_cancelled",
    r: { id: string; customerId: string; requesterId: string },
  ) {
    return this.activity.record(tx, {
      organizationId: p.organizationId,
      customerId: r.customerId,
      actorId: p.employeeId,
      type,
      payload: { requestId: r.id, requesterId: r.requesterId },
    });
  }

  private record(
    tx: Tx,
    p: Principal,
    meta: Meta,
    action: string,
    entityId: string,
    before: object | undefined,
    after: object,
    reason?: string,
  ) {
    return this.audit.record(tx, {
      organizationId: p.organizationId,
      actorUserId: p.userId,
      actorIp: meta.ip,
      action,
      entityType: "CustomerAccessRequest",
      entityId,
      ...(before ? { before: before as never } : {}),
      after: after as never,
      ...(reason !== undefined ? { reason } : {}),
      requestId: meta.requestId,
    });
  }

  /** Requester's view: never customer details; the id only once approved. */
  private requesterView(r: RequestRow) {
    return {
      id: r.id,
      status: r.status,
      phoneE164: r.phoneE164,
      reason: r.reason,
      createdAt: r.createdAt.toISOString(),
      decidedAt: r.decidedAt?.toISOString() ?? null,
      decisionNote: r.decisionNote,
      customerId: r.status === "APPROVED" ? r.customerId : null,
    };
  }

  private reviewView(r: ReviewRow) {
    return {
      id: r.id,
      status: r.status,
      reason: r.reason,
      createdAt: r.createdAt.toISOString(),
      requester: { employeeId: r.requester.id, name: r.requester.name },
      customer: {
        id: r.customer.id,
        displayName: r.customer.displayName,
        phoneE164: r.customer.phones[0]?.phoneE164 ?? r.phoneE164,
        owner: { employeeId: r.customer.owner.id, name: r.customer.owner.name },
      },
      decidedAt: r.decidedAt?.toISOString() ?? null,
      decidedBy: r.decidedBy ? { employeeId: r.decidedBy.id, name: r.decidedBy.name } : null,
      decisionNote: r.decisionNote,
    };
  }
}
