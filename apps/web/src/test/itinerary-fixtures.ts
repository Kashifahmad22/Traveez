import type { ItineraryDetail, ItineraryDay, ItinerarySummary } from "@ghar/contracts";
import { ENQUIRY_ONE } from "./enquiry-fixtures";
import { HOTEL_ID, VEHICLE_ID } from "./catalog-fixtures";
import { uid } from "./admin-fixtures";
import { IDS } from "./fixtures";

/** Contract-valid ENG-2 records. Ids are RFC 9562 v7 UUIDs, as the schemas require. */
export const ITINERARY_ONE = uid(0x9001);
export const ITINERARY_TWO = uid(0x9002);
export const DAY_ONE = uid(0x9101);
export const DAY_TWO = uid(0x9102);
export const ITEM_HOTEL = uid(0x9201);
export const ITEM_VEHICLE = uid(0x9202);

export function itinerarySummary(overrides: Partial<ItinerarySummary> = {}): ItinerarySummary {
  return {
    id: ITINERARY_ONE,
    enquiryId: ENQUIRY_ONE,
    optionNo: 1,
    title: "Goa weekend",
    status: "DRAFT",
    destinations: ["Goa"],
    travelStart: "2027-03-10",
    travelEnd: "2027-03-14",
    nights: 4,
    dayCount: 2,
    archived: false,
    updatedAt: "2026-12-08T10:00:00.000Z",
    ...overrides,
  };
}

export function itineraryDays(): ItineraryDay[] {
  return [
    {
      id: DAY_ONE,
      dayNo: 1,
      date: null,
      title: "Arrive in Panaji",
      description: "Check in and walk the beach.",
      overnightCity: "Goa",
      items: [
        {
          kind: "HOTEL_STAY",
          id: ITEM_HOTEL,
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
      id: DAY_TWO,
      dayNo: 2,
      date: null,
      title: "Old Goa",
      description: null,
      overnightCity: null,
      items: [
        {
          kind: "VEHICLE",
          id: ITEM_VEHICLE,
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

export function itineraryDetail(overrides: Partial<ItineraryDetail> = {}): ItineraryDetail {
  return {
    ...itinerarySummary(),
    adults: 2,
    childAges: [7],
    infants: 0,
    summary: null,
    inclusions: ["Breakfast"],
    exclusions: [],
    days: itineraryDays(),
    owner: { employeeId: IDS.employee, name: "Asha Verma" },
    createdAt: "2026-12-07T09:00:00.000Z",
    version: 3,
    allowedActions: ["edit", "duplicate", "archive"],
    ...overrides,
  };
}

export function itineraryList(items: ItinerarySummary[]) {
  return { items };
}
