/**
 * Notes on a customer or an enquiry (CRM-3-BE, D-070 (3); CRM-4-BE, D-072 (6), (9)).
 *
 * - Customer notes: listing needs crm.view, creating crm.create, editing crm.edit, all on top of the
 *   customer's customers.view record scope. The customer list holds CUSTOMER-parent notes only.
 * - Enquiry notes (parentType ENQUIRY, customerId = the enquiry's customer): listing and creating need
 *   the enquiry within enquiries.view plus crm.view / crm.create. An edit needs the enquiry visible too.
 * - PRIVATE notes are visible to their author and to the organisation owner. The filter is part of
 *   the database query, before the page is cut; lists carry no count.
 * - Only the author edits a note (body and visibility). For anyone else a PATCH is the standard 404,
 *   as is a PRIVATE note the caller may not see. There is no delete.
 * - Note text never goes into audit rows, events, errors or logs: audit carries ids, visibility and
 *   changed field names only.
 */
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  encodeTimelineCursor,
  type CreateNoteRequest,
  type Note,
  type UpdateNoteRequest,
} from "@ghar/contracts";
import { can, type Principal } from "../access/access-core";
import { VersionConflictException } from "../access/exceptions";
import { ActivityWriter } from "../activity/activity-writer";
import { AuditService } from "../audit/audit.service";
import { CustomerAccessService } from "../customers/customer-access.service";
import { EnquiryAccessService } from "../enquiries/enquiry-access.service";
import { lockEnquiryActive } from "../enquiries/enquiry-lock";
import { PrismaService } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";
import { keysetOf, lockCustomerActive, scopedCustomer, type CrmMeta } from "./crm-common";

const AUTHOR = { author: { select: { id: true, name: true } } } as const;
type NoteWithAuthor = Prisma.NoteGetPayload<{ include: typeof AUTHOR }>;

/** Strict view (noteSchema). Only the author may edit, and only with crm.edit. */
export function noteView(p: Principal, n: NoteWithAuthor): Note {
  const mayEdit = n.authorId === p.employeeId && can(p, "crm.edit");
  return {
    id: n.id,
    customerId: n.customerId,
    body: n.body,
    visibility: n.visibility,
    author: { employeeId: n.author.id, name: n.author.name },
    version: n.version,
    createdAt: n.createdAt.toISOString(),
    updatedAt: n.updatedAt.toISOString(),
    allowedActions: mayEdit ? ["edit"] : [],
  };
}

/**
 * Which notes the caller may see at all: RECORD notes, plus PRIVATE notes they wrote. The
 * organisation owner sees every note. Applied in the query, before the page is cut.
 */
function visibleTo(p: Principal): Prisma.NoteWhereInput {
  return p.isOwner ? {} : { OR: [{ visibility: "RECORD" }, { authorId: p.employeeId }] };
}

@Injectable()
export class NotesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CustomerAccessService) private readonly access: CustomerAccessService,
    @Inject(EnquiryAccessService) private readonly enquiries: EnquiryAccessService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ActivityWriter) private readonly activity: ActivityWriter,
  ) {}

  /** CUSTOMER-parent notes of a customer, order createdAt desc, id desc. No count. */
  async list(
    p: Principal,
    customerId: string,
    cursor: string | undefined,
    limit: number,
  ): Promise<{ items: Note[]; nextCursor: string | null }> {
    const cust = await scopedCustomer(this.access, p, customerId);
    return this.page(p, { parentType: "CUSTOMER", customerId: cust.id }, cursor, limit);
  }

  /** ENQUIRY-parent notes of one enquiry (enquiries.view scope, then the PRIVATE filter). */
  async listForEnquiry(
    p: Principal,
    enquiryId: string,
    cursor: string | undefined,
    limit: number,
  ): Promise<{ items: Note[]; nextCursor: string | null }> {
    await this.enquiries.loadScoped(p, "enquiries.view", enquiryId);
    return this.page(p, { parentType: "ENQUIRY", enquiryId }, cursor, limit);
  }

  private async page(
    p: Principal,
    parent: Prisma.NoteWhereInput,
    cursor: string | undefined,
    limit: number,
  ): Promise<{ items: Note[]; nextCursor: string | null }> {
    const after = keysetOf(cursor);
    const afterWhere: Prisma.NoteWhereInput =
      after === null
        ? {}
        : {
            OR: [
              { createdAt: { lt: new Date(after.occurredAt) } },
              { createdAt: new Date(after.occurredAt), id: { lt: after.id } },
            ],
          };
    const rows = await this.prisma.note.findMany({
      where: {
        AND: [{ organizationId: p.organizationId }, parent, visibleTo(p), afterWhere],
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
      include: AUTHOR,
    });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    const nextCursor =
      rows.length > limit && last
        ? encodeTimelineCursor({ occurredAt: last.createdAt.toISOString(), id: last.id })
        : null;
    return { items: page.map((n) => noteView(p, n)), nextCursor };
  }

  async create(
    p: Principal,
    customerId: string,
    b: CreateNoteRequest,
    meta: CrmMeta,
  ): Promise<Note> {
    const cust = await scopedCustomer(this.access, p, customerId);
    const row = await this.prisma.$transaction(async (tx) => {
      await lockCustomerActive(tx, p.organizationId, cust.id);
      const created = await tx.note.create({
        data: {
          organizationId: p.organizationId,
          parentType: "CUSTOMER",
          customerId: cust.id,
          body: b.body,
          visibility: b.visibility,
          authorId: p.employeeId,
        },
        include: AUTHOR,
      });
      await this.audit.record(tx, {
        organizationId: p.organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "NOTE_CREATED",
        entityType: "Note",
        entityId: created.id,
        after: { customerId: cust.id, visibility: created.visibility },
      });
      await this.activity.record(tx, {
        organizationId: p.organizationId,
        customerId: cust.id,
        actorId: p.employeeId,
        type: "note.created",
        payload: { noteId: created.id },
      });
      return created;
    });
    return noteView(p, row);
  }

  /** A note on an enquiry: the enquiry must be visible (404) and active (422 on archive). */
  async createForEnquiry(
    p: Principal,
    enquiryId: string,
    b: CreateNoteRequest,
    meta: CrmMeta,
  ): Promise<Note> {
    const enq = await this.enquiries.loadScoped(p, "enquiries.view", enquiryId);
    const row = await this.prisma.$transaction(async (tx) => {
      const lock = await lockEnquiryActive(tx, p.organizationId, enq.id);
      const created = await tx.note.create({
        data: {
          organizationId: p.organizationId,
          parentType: "ENQUIRY",
          customerId: enq.customerId,
          enquiryId: lock.id,
          body: b.body,
          visibility: b.visibility,
          authorId: p.employeeId,
        },
        include: AUTHOR,
      });
      await this.audit.record(tx, {
        organizationId: p.organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "NOTE_CREATED",
        entityType: "Note",
        entityId: created.id,
        after: {
          customerId: enq.customerId,
          enquiryId: lock.id,
          visibility: created.visibility,
        },
      });
      await this.activity.record(tx, {
        organizationId: p.organizationId,
        customerId: enq.customerId,
        enquiryId: lock.id,
        actorId: p.employeeId,
        type: "note.created",
        payload: { noteId: created.id },
      });
      return created;
    });
    return noteView(p, row);
  }

  async update(p: Principal, noteId: string, b: UpdateNoteRequest, meta: CrmMeta): Promise<Note> {
    const cur = await this.prisma.note.findFirst({
      where: { id: noteId, organizationId: p.organizationId },
      include: AUTHOR,
    });
    // Not the author: the same 404 as a missing note (the note is not theirs to change).
    if (!cur || cur.authorId !== p.employeeId) throw new NotFoundException();
    if (cur.enquiryId !== null) {
      await this.enquiries.loadScoped(p, "enquiries.view", cur.enquiryId);
    } else {
      await scopedCustomer(this.access, p, cur.customerId);
    }

    const row = await this.prisma.$transaction(async (tx) => {
      // Lock and archived checks first; the note is re-read under the lock.
      if (cur.enquiryId !== null) {
        await lockEnquiryActive(tx, p.organizationId, cur.enquiryId);
      } else {
        await lockCustomerActive(tx, p.organizationId, cur.customerId);
      }
      const latest = await tx.note.findFirst({
        where: { id: cur.id, organizationId: p.organizationId },
        include: AUTHOR,
      });
      if (!latest) throw new NotFoundException();

      const changed: string[] = [];
      if (b.body !== undefined && b.body !== latest.body) changed.push("body");
      if (b.visibility !== undefined && b.visibility !== latest.visibility)
        changed.push("visibility");

      // A request that changes nothing writes nothing; a stale expectedVersion is still a conflict.
      if (changed.length === 0) {
        if (b.expectedVersion !== latest.version)
          throw new VersionConflictException(String(latest.version));
        return latest;
      }

      const res = await tx.note.updateMany({
        where: { id: cur.id, organizationId: p.organizationId, version: b.expectedVersion },
        data: {
          ...(b.body !== undefined ? { body: b.body } : {}),
          ...(b.visibility !== undefined ? { visibility: b.visibility } : {}),
          version: { increment: 1 },
        },
      });
      if (res.count === 0) {
        const now = await tx.note.findFirstOrThrow({
          where: { id: cur.id, organizationId: p.organizationId },
          select: { version: true },
        });
        throw new VersionConflictException(String(now.version));
      }
      const updated = await tx.note.findUniqueOrThrow({
        where: { id: cur.id },
        include: AUTHOR,
      });
      await this.audit.record(tx, {
        organizationId: p.organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "NOTE_UPDATED",
        entityType: "Note",
        entityId: cur.id,
        after: {
          customerId: cur.customerId,
          ...(cur.enquiryId !== null ? { enquiryId: cur.enquiryId } : {}),
          visibility: updated.visibility,
          changedFields: changed,
        },
      });
      await this.activity.record(tx, {
        organizationId: p.organizationId,
        customerId: cur.customerId,
        ...(cur.enquiryId !== null ? { enquiryId: cur.enquiryId } : {}),
        actorId: p.employeeId,
        type: "note.updated",
        payload: { noteId: cur.id },
      });
      return updated;
    });
    return noteView(p, row);
  }
}
