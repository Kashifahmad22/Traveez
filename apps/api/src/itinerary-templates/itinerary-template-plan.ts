/**
 * The stored day plan of an itinerary template (ENG-3-BE, D-089). The template keeps its days as a
 * JSON array in the same value shape as an itinerary's plan (itinerary-plan.ts), so the request
 * input, the stored value and the copy into a new option share one canonical form. The JSON is
 * validated on every read: it is written only by this module, but it is still parsed, not trusted.
 * Also the 422 `contains_unavailable_items` and `template_not_available` rule helpers, shared with
 * POST /itineraries.
 */
import { z } from "zod";
import {
  ITINERARY_ITEM_KINDS,
  type ITINERARY_TEMPLATES_BUSINESS_RULE_CODES,
  mealPlanSchema,
} from "@ghar/contracts";
import { BusinessRuleException } from "../access/exceptions";
import type { Prisma } from "../generated/prisma/client";
import { availabilityOf, type PlanDayValues } from "../itineraries/itinerary-plan";
import type { Tx } from "../db/prisma.service";

export type ItineraryTemplateRuleCode = (typeof ITINERARY_TEMPLATES_BUSINESS_RULE_CODES)[number];

/** A 422 BUSINESS_RULE_VIOLATION with one field error (empty path). */
export function templateRule(
  code: ItineraryTemplateRuleCode,
  message: string,
): BusinessRuleException {
  return new BusinessRuleException([{ path: "", code, message }]);
}

const storedItemSchema = z.object({
  kind: z.enum(ITINERARY_ITEM_KINDS),
  hotelId: z.string().nullable(),
  vehicleId: z.string().nullable(),
  nights: z.number().int().nullable(),
  rooms: z.number().int().nullable(),
  mealPlan: mealPlanSchema.nullable(),
  roomDescription: z.string().nullable(),
  title: z.string().nullable(),
  description: z.string().nullable(),
});

const storedDaysSchema = z.array(
  z.object({
    title: z.string(),
    description: z.string().nullable(),
    overnightCity: z.string().nullable(),
    items: z.array(storedItemSchema),
  }),
);

/** The stored day plan in the itinerary plan shape. Throws on a malformed stored value. */
export function storedPlan(json: Prisma.JsonValue): PlanDayValues[] {
  return storedDaysSchema.parse(json);
}

/** The plan as the JSON column value. */
export function toStoredDays(plan: PlanDayValues[]): Prisma.InputJsonArray {
  return plan as unknown as Prisma.InputJsonArray;
}

/** The hotel and vehicle ids a plan refers to (duplicates allowed). */
export function planRefs(plan: PlanDayValues[]): { hotelIds: string[]; vehicleIds: string[] } {
  const hotelIds: string[] = [];
  const vehicleIds: string[] = [];
  for (const d of plan)
    for (const it of d.items) {
      if (it.hotelId) hotelIds.push(it.hotelId);
      if (it.vehicleId) vehicleIds.push(it.vehicleId);
    }
  return { hotelIds, vehicleIds };
}

/**
 * Copying a template into an option, or an option into a template, needs every referenced hotel and
 * vehicle to be selectable right now. Otherwise 422 contains_unavailable_items.
 */
export async function assertPlanSelectable(
  db: Tx,
  organizationId: string,
  plan: PlanDayValues[],
  message: string,
): Promise<void> {
  const refs = planRefs(plan);
  const avail = await availabilityOf(db, organizationId, refs.hotelIds, refs.vehicleIds);
  const unavailable =
    refs.hotelIds.some((h) => !avail.hotelIds.has(h)) ||
    refs.vehicleIds.some((v) => !avail.vehicleIds.has(v));
  if (unavailable) throw templateRule("contains_unavailable_items", message);
}
