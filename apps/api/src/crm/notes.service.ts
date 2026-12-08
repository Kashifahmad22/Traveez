/**
 * Notes on a customer (CRM-3-BE, D-070 (3)). Listing needs crm.view, creating crm.create, editing
 * crm.edit, all on top of the customer's customers.view record scope.
 *
 * - PRIVATE notes are visible to their author and to the organisation owner. The filter is part of
 *   the database query, before the page is cut; lists carry no count.
 * - Only the author edits a note (body and visibility). For anyone else a PATCH is the standard 404,
 *   as is a PRIVATE note the caller may not see. There is no delete in CRM-3.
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
 * Which notes of a customer the caller may see at all: RECORD notes, plus PRIVATE notes they
 * wrote. The organisation owner sees every note. Applied in the query, before the page is cut.
 */
function visibleTo(p: Principal): Prisma.NoteWhereInput {
  return p.isOwner ? {} : { OR: [{ visibility: "RECORD" }, { authorId: p.employeeId }] };
}

@Injectable()
export class NotesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CustomerAccessService) private readonly access: CustomerAccessService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ActivityWriter) private readonly activity: ActivityWriter,
  ) {}

  /** Order createdAt desc, id desc. No count. */
  async list(
    p: Principal,
    customerId: string,
    cursor: string | undefined,
    limit: number,
  ): Promise<{ items: Note[]; nextCursor: string | null }> {
    const cust = await scopedCustomer(this.access, p, customerId);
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
        AND: [{ organizationId: p.organizationId, customerId: cust.id }, visibleTo(p), afterWhere],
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

  async update(p: Principal, noteId: string, b: UpdateNoteRequest, meta: CrmMeta): Promise<Note> {
    const cur = await this.prisma.note.findFirst({
      where: { id: noteId, organizationId: p.organizationId },
      include: AUTHOR,
    });
    // Not the author: the same 404 as a missing note (the note is not theirs to change).
    if (!cur || cur.authorId !== p.employeeId) throw new NotFoundException();
    await scopedCustomer(this.access, p, cur.customerId);

    const row = await this.prisma.$transaction(async (tx) => {
      // Lock and archived check first; the note is re-read under the lock.
      await lockCustomerActive(tx, p.organizationId, cur.customerId);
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
          visibility: updated.visibility,
          changedFields: changed,
        },
      });
      await this.activity.record(tx, {
        organizationId: p.organizationId,
        customerId: cur.customerId,
        actorId: p.employeeId,
        type: "note.updated",
        payload: { noteId: cur.id },
      });
      return updated;
    });
    return noteView(p, row);
  }
}
