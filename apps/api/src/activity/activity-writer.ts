/**
 * The one writer of ActivityEvent rows (CRM-2-BE D-068, extended by CRM-3-BE D-070; orchestrator-owned).
 *
 * - Runs only inside the caller's transaction (`tx`), so an event commits or rolls back with the
 *   business change it records. It never opens, commits or retries a transaction itself, and the
 *   root client (which would commit the event on its own) is refused.
 * - Writes only the event types whose producer is CRM-2-BE, CRM-3-BE or CRM-4-BE (registry `producer`).
 *   CRM-5 types are refused until their producer exists.
 * - Stored payloads are strict: ids, enums and changed field NAMES only. Never old or new values,
 *   names, note text, interaction summaries, phone numbers, email, GSTIN, identity documents or
 *   money. Employee names are resolved when the timeline is read, so a payload holds ids, not names.
 * - Sensitivity and entity type come from the registry, never from the caller.
 */
import { Inject, Injectable } from "@nestjs/common";
import {
  CRM_ACTIVITY_PAYLOADS,
  CUSTOMER_TIMELINE_FIELDS,
  ENQUIRY_ACTIVITY_PAYLOADS,
  CUSTOMER_TYPES,
  TASK_ACTIVITY_PAYLOADS,
  idSchema,
  TIMELINE_EVENT_REGISTRY,
  type TimelineEntity,
  type TimelineEventType,
} from "@ghar/contracts";
import { z } from "zod";
import { PrismaService, type Tx } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";

const accessRequest = z.strictObject({ requestId: idSchema, requesterId: idSchema });

/** Stored payload per event type this module writes (the read side maps these to the views). */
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
  // CRM-3-BE: the contract's stored payloads (ids and codes only).
  ...CRM_ACTIVITY_PAYLOADS,
  // CRM-4-BE: enquiry events (ids and codes only).
  ...ENQUIRY_ACTIVITY_PAYLOADS,
  // CRM-5-BE: task events (ids and codes only, D-081 (6)).
  ...TASK_ACTIVITY_PAYLOADS,
} as const satisfies Partial<Record<TimelineEventType, z.ZodType>>;

export type WritableEventType = keyof typeof STORED_PAYLOADS;
export type StoredPayload<T extends WritableEventType> = z.infer<(typeof STORED_PAYLOADS)[T]>;

export const WRITABLE_EVENT_TYPES: ReadonlySet<WritableEventType> = new Set(
  (Object.keys(TIMELINE_EVENT_REGISTRY) as TimelineEventType[]).filter(
    (t): t is WritableEventType =>
      (TIMELINE_EVENT_REGISTRY[t].producer === "CRM-2-BE" ||
        TIMELINE_EVENT_REGISTRY[t].producer === "CRM-3-BE" ||
        TIMELINE_EVENT_REGISTRY[t].producer === "CRM-4-BE" ||
        TIMELINE_EVENT_REGISTRY[t].producer === "CRM-5-BE") &&
      t in STORED_PAYLOADS,
  ),
);

export type ActivityInput = {
  [T in WritableEventType]: {
    organizationId: string;
    customerId: string;
    /** The enquiry the event is about (required for enquiry.* events; equals the payload's id). */
    enquiryId?: string | undefined;
    /** The acting employee; null for system events. */
    actorId: string | null;
    type: T;
    payload: StoredPayload<T>;
  };
}[WritableEventType];

/** The record an event is about: the customer, or the id the payload names. */
function entityIdOf(entity: TimelineEntity, customerId: string, payload: Record<string, unknown>) {
  switch (entity) {
    case "ACCESS_REQUEST":
      return payload.requestId as string;
    case "TRAVELLER":
      return payload.travellerId as string;
    case "INTERACTION":
      return payload.interactionId as string;
    case "NOTE":
      return payload.noteId as string;
    case "ENQUIRY":
      return payload.enquiryId as string;
    case "TASK":
      return payload.taskId as string;
    default:
      return customerId;
  }
}

@Injectable()
export class ActivityWriter {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async record(tx: Tx, e: ActivityInput): Promise<void> {
    if ((tx as unknown) === this.prisma) {
      throw new Error("ActivityWriter must run inside the caller's transaction");
    }
    if (!WRITABLE_EVENT_TYPES.has(e.type)) {
      throw new Error(`${String(e.type)} is not written by CRM-2-BE to CRM-5-BE`);
    }
    const payload = STORED_PAYLOADS[e.type].parse(e.payload) as Prisma.InputJsonObject;
    const def = TIMELINE_EVENT_REGISTRY[e.type];
    // An enquiry event names its enquiry twice (row and payload); they must agree.
    if (
      def.module === "enquiries" &&
      (e.enquiryId === undefined || e.enquiryId !== payload.enquiryId)
    ) {
      throw new Error(`${e.type} needs the enquiry it is about`);
    }
    await tx.activityEvent.create({
      data: {
        organizationId: e.organizationId,
        customerId: e.customerId,
        enquiryId: e.enquiryId ?? null,
        actorId: e.actorId,
        eventType: e.type,
        entityType: def.entity,
        entityId: entityIdOf(def.entity, e.customerId, payload),
        sensitivity: def.sensitivity,
        payload,
      },
    });
  }
}
