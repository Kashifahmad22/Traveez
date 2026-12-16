import {
  createRoomCategoryRequestSchema,
  updateRoomCategoryRequestSchema,
  type CreateRoomCategoryRequest,
  type RoomCategory,
  type UpdateRoomCategoryRequest,
} from "@ghar/contracts";
import { zodErrorsByField } from "../shared/server-field-errors";

/**
 * Room category form, planned before anything is sent. The contract schemas decide the rules (occupancy
 * fits: maxAdults ≤ maxOccupancy ≤ maxAdults + maxChildren); the form only turns text into numbers and
 * sends changed fields on edit.
 */

export interface RoomFormValues {
  name: string;
  maxAdults: string;
  maxChildren: string;
  maxOccupancy: string;
  bedType: string;
  description: string;
}
export type RoomField = keyof RoomFormValues;
export const ROOM_FIELDS: readonly RoomField[] = [
  "name",
  "maxAdults",
  "maxChildren",
  "maxOccupancy",
  "bedType",
  "description",
];
export type RoomErrors = Partial<Record<RoomField, string>>;

export type RoomPlan<T> =
  { ok: true; body: T } | { ok: false; errors: RoomErrors; message?: string };

const COUNT_FIELDS = ["maxAdults", "maxChildren", "maxOccupancy"] as const;

export function emptyRoomValues(): RoomFormValues {
  return {
    name: "",
    maxAdults: "2",
    maxChildren: "0",
    maxOccupancy: "2",
    bedType: "",
    description: "",
  };
}

export function roomValues(room: RoomCategory): RoomFormValues {
  return {
    name: room.name,
    maxAdults: String(room.maxAdults),
    maxChildren: String(room.maxChildren),
    maxOccupancy: String(room.maxOccupancy),
    bedType: room.bedType ?? "",
    description: room.description ?? "",
  };
}

function count(text: string): number {
  return Number(text.trim());
}

function countErrors(values: RoomFormValues): RoomErrors {
  const errors: RoomErrors = {};
  if (values.name.trim() === "") errors.name = "Enter a name for the room category.";
  for (const field of COUNT_FIELDS) {
    if (!/^\d+$/.test(values[field].trim())) errors[field] = "Enter a whole number.";
  }
  return errors;
}

export function planRoomCreate(values: RoomFormValues): RoomPlan<CreateRoomCategoryRequest> {
  const early = countErrors(values);
  if (Object.keys(early).length > 0) return { ok: false, errors: early };
  const description = values.description.trim();
  const parsed = createRoomCategoryRequestSchema.safeParse({
    name: values.name.trim(),
    maxAdults: count(values.maxAdults),
    maxChildren: count(values.maxChildren),
    maxOccupancy: count(values.maxOccupancy),
    ...(values.bedType === "" ? {} : { bedType: values.bedType }),
    ...(description === "" ? {} : { description }),
  });
  if (!parsed.success) return rejected(parsed.error.issues);
  return { ok: true, body: parsed.data };
}

/** Sends only what changed, with the version the form opened with. */
export function planRoomUpdate(
  values: RoomFormValues,
  baseline: RoomCategory,
): RoomPlan<UpdateRoomCategoryRequest> {
  const early = countErrors(values);
  if (Object.keys(early).length > 0) return { ok: false, errors: early };
  const body: Record<string, unknown> = { expectedVersion: baseline.version };
  const name = values.name.trim();
  if (name !== baseline.name) body.name = name;
  const occupancy = {
    maxAdults: count(values.maxAdults),
    maxChildren: count(values.maxChildren),
    maxOccupancy: count(values.maxOccupancy),
  };
  if (
    occupancy.maxAdults !== baseline.maxAdults ||
    occupancy.maxChildren !== baseline.maxChildren ||
    occupancy.maxOccupancy !== baseline.maxOccupancy
  ) {
    body.occupancy = occupancy;
  }
  const bedType = values.bedType === "" ? null : values.bedType;
  if (bedType !== baseline.bedType) body.bedType = bedType;
  const description = values.description.trim() === "" ? null : values.description.trim();
  if (description !== baseline.description) body.description = description;
  if (Object.keys(body).length === 1) {
    return { ok: false, errors: {}, message: "Nothing has changed." };
  }
  const parsed = updateRoomCategoryRequestSchema.safeParse(body);
  if (!parsed.success) return rejected(parsed.error.issues);
  return { ok: true, body: parsed.data };
}

function rejected(issues: readonly { path: readonly PropertyKey[]; message: string }[]): {
  ok: false;
  errors: RoomErrors;
  message?: string;
} {
  const errors = zodErrorsByField(issues, ROOM_FIELDS);
  const message = Object.keys(errors).length === 0 ? issues[0]?.message : undefined;
  return message === undefined ? { ok: false, errors } : { ok: false, errors, message };
}
