/**
 * Views of itinerary templates (ENG-3-BE, D-089). Strict wire shapes come from packages/contracts
 * (itineraryTemplateSummarySchema, itineraryTemplateDetailSchema). Hotels and vehicles appear only as
 * the cost-free selection subset plus `available`, exactly as in itinerary views. No supplier is
 * joined and no price, cost, rate or tax exists in a template.
 */
import type {
  ITINERARY_TEMPLATE_ALLOWED_ACTIONS,
  ItineraryTemplateDetail,
  ItineraryTemplateSummary,
} from "@ghar/contracts";
import type { PrismaService } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";
import { availabilityOf, type PlanDayValues } from "../itineraries/itinerary-plan";
import { storedPlan } from "./itinerary-template-plan";

export type TemplateAction = (typeof ITINERARY_TEMPLATE_ALLOWED_ACTIONS)[number];

export const TEMPLATE_INCLUDE = {
  createdBy: { select: { id: true, name: true } },
} satisfies Prisma.ItineraryTemplateInclude;

export type TemplateRow = Prisma.ItineraryTemplateGetPayload<{
  include: typeof TEMPLATE_INCLUDE;
}>;

const isoDate = (d: Date): string => d.toISOString();

/**
 * Actions the caller may take now. An active template offers edit and archive; an archived one
 * offers restore only. Each needs the caller's right to change it (creator or scope all).
 */
export function templateActions(
  archived: boolean,
  can: { edit: boolean; remove: boolean },
): TemplateAction[] {
  if (archived) return can.remove ? ["restore"] : [];
  const out: TemplateAction[] = [];
  if (can.edit) out.push("edit");
  if (can.remove) out.push("archive");
  return out;
}

export function summaryOf(row: TemplateRow, actions: TemplateAction[]): ItineraryTemplateSummary {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    tags: [...row.tags],
    destinations: [...row.destinations],
    nights: row.nights,
    summary: row.summary,
    inclusions: [...row.inclusions],
    exclusions: [...row.exclusions],
    dayCount: storedPlan(row.days).length,
    createdBy: { employeeId: row.createdBy.id, name: row.createdBy.name },
    archived: row.archivedAt !== null,
    version: row.version,
    allowedActions: actions,
    createdAt: isoDate(row.createdAt),
    updatedAt: isoDate(row.updatedAt),
  };
}

/**
 * The detail view. `db` loads the referenced hotel and vehicle records (any state: an archived one
 * still shows its name, with `available: false`). A reference with no record cannot happen (hotels
 * and vehicles are never deleted), so it is a data error.
 */
export async function detailOf(
  db: PrismaService,
  row: TemplateRow,
  actions: TemplateAction[],
): Promise<ItineraryTemplateDetail> {
  const plan = storedPlan(row.days);
  const hotelIds = new Set<string>();
  const vehicleIds = new Set<string>();
  for (const d of plan)
    for (const it of d.items) {
      if (it.hotelId) hotelIds.add(it.hotelId);
      if (it.vehicleId) vehicleIds.add(it.vehicleId);
    }
  const [hotels, vehicles, avail] = await Promise.all([
    hotelIds.size === 0
      ? []
      : db.hotel.findMany({
          where: { organizationId: row.organizationId, id: { in: [...hotelIds] } },
          select: { id: true, name: true, city: true, starCategory: true },
        }),
    vehicleIds.size === 0
      ? []
      : db.vehicle.findMany({
          where: { organizationId: row.organizationId, id: { in: [...vehicleIds] } },
          select: { id: true, name: true, vehicleType: true, seats: true },
        }),
    availabilityOf(db, row.organizationId, [...hotelIds], [...vehicleIds]),
  ]);
  const hotelById = new Map(hotels.map((h) => [h.id, h]));
  const vehicleById = new Map(vehicles.map((v) => [v.id, v]));

  return {
    ...summaryOf(row, actions),
    days: plan.map((d, i) => dayOf(d, i + 1, hotelById, vehicleById, avail)),
  };

  function dayOf(
    d: PlanDayValues,
    dayNo: number,
    hotelMap: Map<string, (typeof hotels)[number]>,
    vehicleMap: Map<string, (typeof vehicles)[number]>,
    a: Awaited<ReturnType<typeof availabilityOf>>,
  ): ItineraryTemplateDetail["days"][number] {
    return {
      dayNo,
      title: d.title,
      description: d.description,
      overnightCity: d.overnightCity,
      items: d.items.map((it): ItineraryTemplateDetail["days"][number]["items"][number] => {
        switch (it.kind) {
          case "HOTEL_STAY": {
            const h = hotelMap.get(it.hotelId ?? "");
            if (!h) throw new Error(`template hotel ${it.hotelId} has no record`);
            return {
              kind: "HOTEL_STAY",
              hotel: {
                id: h.id,
                name: h.name,
                city: h.city,
                starCategory: h.starCategory,
                available: a.hotelIds.has(h.id),
              },
              nights: it.nights ?? 0,
              rooms: it.rooms ?? 0,
              mealPlan: it.mealPlan,
              roomDescription: it.roomDescription,
            };
          }
          case "VEHICLE": {
            const v = vehicleMap.get(it.vehicleId ?? "");
            if (!v) throw new Error(`template vehicle ${it.vehicleId} has no record`);
            return {
              kind: "VEHICLE",
              vehicle: {
                id: v.id,
                name: v.name,
                vehicleType: v.vehicleType,
                seats: v.seats,
                available: a.vehicleIds.has(v.id),
              },
              description: it.description,
            };
          }
          case "ACTIVITY":
            return { kind: "ACTIVITY", title: it.title ?? "", description: it.description };
          case "NOTE":
            return { kind: "NOTE", description: it.description ?? "" };
        }
      }),
    };
  }
}
