import {
  bookingOperationalDetailSchema,
  type BookingDetail,
  type BookingSummary,
  type QuotationCustomerView,
} from "@ghar/contracts";
import { uid } from "./admin-fixtures";
import { IDS } from "./fixtures";
import { CUSTOMER_ONE } from "./customer-fixtures";
import { ENQUIRY_ONE } from "./enquiry-fixtures";
import { QUOTATION_ONE } from "./quotation-fixtures";

export const BOOKING_ONE = uid(0x8001);
export const BOOKING_TWO = uid(0x8002);
export const BOOKING_NUMBER = "B-2026-0001";
export const BOOKING_TEST_TIME = "2026-12-09T08:00:00.000Z";
export const ACCEPTED_TOTAL_PAISE = "1200000";

type CommercialSummary = Extract<BookingSummary, { audience: "COMMERCIAL" }>;
type CommercialDetail = Extract<BookingDetail, { audience: "COMMERCIAL" }>;
type OperationalDetail = Extract<BookingDetail, { audience: "OPERATIONAL" }>;

export function bookingSummary(overrides: Partial<CommercialSummary> = {}): CommercialSummary {
  return {
    audience: "COMMERCIAL",
    id: BOOKING_ONE,
    number: BOOKING_NUMBER,
    status: "PENDING_CONFIRMATION",
    customerId: CUSTOMER_ONE,
    customerName: "Meera Iyer",
    enquiryId: ENQUIRY_ONE,
    quotationId: QUOTATION_ONE,
    quotationNumber: "Q-2026-0001",
    versionNo: 1,
    travelStart: "2026-12-20",
    travelEnd: "2026-12-23",
    travellers: { adults: 2, children: 1, infants: 0 },
    totalPaise: ACCEPTED_TOTAL_PAISE,
    paymentStatus: { status: "UNPAID", overdue: false },
    createdAt: BOOKING_TEST_TIME,
    updatedAt: BOOKING_TEST_TIME,
    ...overrides,
  };
}

/** The customer view of the accepted version, cost-free as the API returns it. */
export function acceptedView(): QuotationCustomerView {
  return {
    number: "Q-2026-0001",
    versionNo: 1,
    quoteDate: "2026-12-08",
    customerName: "Meera Iyer",
    itinerary: {
      title: "Goa weekend",
      destinations: ["Goa"],
      travelStart: "2026-12-20",
      travelEnd: "2026-12-23",
      nights: 3,
      adults: 2,
      childAges: [7],
      infants: 0,
      summary: null,
      days: [
        {
          id: uid(0x8201),
          dayNo: 1,
          date: "2026-12-20",
          title: "Arrive in Goa",
          description: "Airport pickup and check in.",
          overnightCity: "Goa",
          items: [
            {
              kind: "HOTEL_STAY",
              id: uid(0x8202),
              hotel: {
                id: uid(0x8203),
                name: "Beach Resort",
                city: "Goa",
                starCategory: null,
                available: true,
              },
              nights: 3,
              rooms: 1,
              mealPlan: "CP",
              roomDescription: "Deluxe sea view",
            },
            { kind: "NOTE", id: uid(0x8204), description: "Carry ID proofs." },
          ],
        },
      ],
    },
    inclusions: ["Breakfast daily"],
    exclusions: ["Personal expenses"],
    termsText: "Rates subject to availability at booking.",
    paymentTermsText: "30% advance, balance 7 days before travel.",
    notesToCustomer: null,
    validUntil: "2027-01-31",
    pricing: {
      lines: [
        {
          id: uid(0x8205),
          category: "HOTEL",
          description: "Hotel stay, Goa beach resort",
          quantity: 3,
          sellExTaxPaise: ACCEPTED_TOTAL_PAISE,
          customerTax: [],
          customerTaxPaise: "0",
          totalPaise: ACCEPTED_TOTAL_PAISE,
        },
      ],
      taxSummary: [],
      totals: {
        sellExTaxPaise: ACCEPTED_TOTAL_PAISE,
        customerTaxPaise: "0",
        grandTotalPaise: ACCEPTED_TOTAL_PAISE,
      },
      tcs: { status: "NOT_APPLICABLE", ruleCode: null, rateBps: null },
      estimate: false,
    },
  };
}

export function bookingDetail(overrides: Partial<CommercialDetail> = {}): CommercialDetail {
  return {
    ...bookingSummary(),
    version: 1,
    owner: { employeeId: IDS.employee, name: "Asha Verma" },
    acceptance: {
      acceptedAt: "2026-12-09T04:30:00.000Z",
      channel: "WHATSAPP",
      note: "Confirmed on call back",
      recordedBy: { employeeId: IDS.employee, name: "Asha Verma" },
      recordedAt: BOOKING_TEST_TIME,
    },
    accepted: acceptedView(),
    arrivalDetails: null,
    departureDetails: null,
    operationalNotes: null,
    cancellationReason: null,
    allowedTransitions: ["CONFIRMED", "CANCELLED"],
    canEdit: false,
    history: [
      {
        id: uid(0x8301),
        kind: "CREATED",
        fromStatus: null,
        toStatus: "PENDING_CONFIRMATION",
        reason: null,
        changedFields: [],
        actor: { employeeId: IDS.employee, name: "Asha Verma" },
        at: BOOKING_TEST_TIME,
      },
    ],
    ...overrides,
  };
}

/** What a hotel, transport or operations user receives: no total, pricing or payment terms (D-078 review). */
export function operationalBookingDetail(): OperationalDetail {
  const without = (o: object, keys: string[]) =>
    Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
  const commercial = bookingDetail();
  return bookingOperationalDetailSchema.parse({
    ...without(commercial, ["totalPaise", "accepted"]),
    audience: "OPERATIONAL",
    accepted: without(commercial.accepted, ["pricing", "paymentTermsText"]),
  });
}
