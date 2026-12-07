/**
 * The one writer of ActivityEvent rows (CRM-2-BE, D-068; orchestrator-owned).
 *
 * - Runs only inside the caller's transaction (`tx`), so an event commits or rolls back with the
 *   business change it records. It never opens, commits or retries a transaction itself, and the
 *   root client (which would commit the event on its own) is refused.
 * - Writes only the event types this task produces (registry `producer: "CRM-2-BE"`). CRM-3/4/5
 *   types are refused until their producers exist.
 * - Stored payloads are strict: ids, enums and changed field NAMES only. Never old or new values,
 *   phone numbers, email, GSTIN, identity documents or money. Employee names are resolved when the
 *   timeline is read, so a payload holds ids, not names.
 * - Sensitivity and entity type come from the registry, never from the caller.
 */
import { Inject, Injectable } from "@nestjs/common";
import {
  CUSTOMER_TIMELINE_FIELDS,
  CUSTOMER_TYPES,
  idSchema,
  TIMELINE_EVENT_REGISTRY,
  type TimelineEventType,
} from "@ghar/contracts";
import { z } from "zod";
import { PrismaService, type Tx } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";

const accessRequest = z.strictObject({ requestId: idSchema, requesterId: idSchema });

/** Stored payload per event type this task writes (the read side maps these to the views). */
export const STORED_PAYLOADS = {
  "customer.created": z.strictObject({
    displayName: z.string().min(1).max(200),
    type: z.enum(CUSTOMER_TYPES),
  }),
  "customer.updated": z.strictObject({
    changedFields: z.array(z.enum(CUSTOMER_TIMELINE_FIELDS)).min(1),
  }),
  "customer.archived": z.strictObject({}),
  "customer.restored": z.strictObject({}),
  "customer.owner_changed": z.strictObject({
    fromEmployeeId: idSchema.nullable(),
    toEmployeeId: idSchema,
  }),
  "customer.access_requested": accessRequest,
  "customer.access_approved": accessRequest,
  "customer.access_rejected": accessRequest,
  "customer.access_cancelled": accessRequest,
} as const satisfies Partial<Record<TimelineEventType, z.ZodType>>;

export type WritableEventType = keyof typeof STORED_PAYLOADS;
export type StoredPayload<T extends WritableEventType> = z.infer<(typeof STORED_PAYLOADS)[T]>;

export const WRITABLE_EVENT_TYPES: ReadonlySet<WritableEventType> = new Set(
  (Object.keys(TIMELINE_EVENT_REGISTRY) as TimelineEventType[]).filter(
    (t): t is WritableEventType =>
      TIMELINE_EVENT_REGISTRY[t].producer === "CRM-2-BE" && t in STORED_PAYLOADS,
  ),
);

export type ActivityInput = {
  [T in WritableEventType]: {
    organizationId: string;
    customerId: string;
    /** The acting employee; null for system events. */
    actorId: string | null;
    type: T;
    payload: StoredPayload<T>;
  };
}[WritableEventType];

@Injectable()
export class ActivityWriter {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async record(tx: Tx, e: ActivityInput): Promise<void> {
    if ((tx as unknown) === this.prisma) {
      throw new Error("ActivityWriter must run inside the caller's transaction");
    }
    if (!WRITABLE_EVENT_TYPES.has(e.type)) {
      throw new Error(`${String(e.type)} is not written by CRM-2-BE`);
    }
    const payload = STORED_PAYLOADS[e.type].parse(e.payload) as Prisma.InputJsonObject;
    const def = TIMELINE_EVENT_REGISTRY[e.type];
    const entityId = def.entity === "ACCESS_REQUEST" ? (payload.requestId as string) : e.customerId;
    await tx.activityEvent.create({
      data: {
        organizationId: e.organizationId,
        customerId: e.customerId,
        actorId: e.actorId,
        eventType: e.type,
        entityType: def.entity,
        entityId,
        sensitivity: def.sensitivity,
        payload,
      },
    });
  }
}
