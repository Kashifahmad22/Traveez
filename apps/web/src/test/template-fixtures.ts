import type { ItineraryTemplateDetail, ItineraryTemplateSummary } from "@ghar/contracts";
import { HOTEL_ID, VEHICLE_ID } from "./catalog-fixtures";
import { uid } from "./admin-fixtures";
import { IDS } from "./fixtures";

/** Contract-valid ENG-3 template records. Ids are RFC 9562 v7 UUIDs, as the schemas require. */
export const TEMPLATE_ONE = uid(0xa001);
export const TEMPLATE_TWO = uid(0xa002);

export function templateSummary(
  overrides: Partial<ItineraryTemplateSummary> = {},
): ItineraryTemplateSummary {
  return {
    id: TEMPLATE_ONE,
    name: "Goa long weekend",
    description: "Beach stay with a Old Goa day trip.",
    tags: ["beach", "family"],
    destinations: ["Goa"],
    nights: 4,
    summary: null,
    inclusions: ["Breakfast"],
    exclusions: [],
    dayCount: 2,
    createdBy: { employeeId: IDS.employee, name: "Asha Verma" },
    archived: false,
    version: 2,
    allowedActions: ["edit", "archive"],
    createdAt: "2026-12-10T09:00:00.000Z",
    updatedAt: "2026-12-11T09:00:00.000Z",
    ...overrides,
  };
}

export function templateDays(): ItineraryTemplateDetail["days"] {
  return [
    {
      dayNo: 1,
      title: "Arrive in Panaji",
      description: "Check in and walk the beach.",
      overnightCity: "Goa",
      items: [
        {
          kind: "HOTEL_STAY",
          hotel: {
            id: HOTEL_ID,
            name: "Sea View Resort",
            city: "Goa",
            starCategory: "FOUR_STAR",
            available: true,
          },
          nights: 2,
          rooms: 1,
          mealPlan: "CP",
          roomDescription: null,
        },
      ],
    },
    {
      dayNo: 2,
      title: "Old Goa",
      description: null,
      overnightCity: null,
      items: [
        {
          kind: "VEHICLE",
          vehicle: {
            id: VEHICLE_ID,
            name: "Toyota Innova Crysta",
            vehicleType: "MUV",
            seats: 7,
            available: true,
          },
          description: null,
        },
      ],
    },
  ];
}

export function templateDetail(
  overrides: Partial<ItineraryTemplateDetail> = {},
): ItineraryTemplateDetail {
  return {
    ...templateSummary(),
    days: templateDays(),
    ...overrides,
  };
}

export function templateList(
  items: ItineraryTemplateSummary[],
  page: { page?: number; total?: number } = {},
) {
  return {
    items,
    page: page.page ?? 1,
    pageSize: 25,
    total: page.total ?? items.length,
  };
}
