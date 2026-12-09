/**
 * The model a quotation PDF is rendered from (QUO-002-BE, D-077). Pure: it reads only the customer
 * view of one APPROVED version (customerViewOf: stored snapshots, never the internal row, a SALES or a
 * COSTING view), the organisation's public contact fields and the customer's name and primary number.
 * Nothing else reaches the PDF: no GSTIN (not verified yet), no address or logo (no fields), no costs,
 * suppliers, hotel or vehicle ids, availability flags or interaction notes.
 */
import type { QuotationCustomerView } from "@ghar/contracts";
import { mealPlanLabel, starLabel, vehicleTypeLabel } from "./quotation-pdf-format";

/** Organisation fields printed in the header (public contact data only). */
export interface PdfOrganization {
  legalName: string;
  tradeName: string;
  contactPhone: string | null;
  contactEmail: string | null;
  website: string | null;
}

export type PdfItem =
  | {
      kind: "HOTEL_STAY";
      hotelName: string;
      city: string;
      starCategory: string | null;
      nights: number;
      rooms: number;
      mealPlan: string | null;
      roomDescription: string | null;
    }
  | {
      kind: "VEHICLE";
      vehicleName: string;
      vehicleType: string;
      seats: number;
      description: string | null;
    }
  | { kind: "ACTIVITY"; title: string; description: string | null }
  | { kind: "NOTE"; description: string };

export interface PdfDay {
  dayNo: number;
  date: string | null;
  title: string;
  description: string | null;
  overnightCity: string | null;
  items: PdfItem[];
}

export interface PdfPricingLine {
  description: string;
  quantity: number;
  /** Customer amount of the line before tax (integer-string paise); lines add up to the subtotal. */
  sellExTaxPaise: string;
}

export interface PdfTaxRow {
  component: "CGST" | "SGST" | "IGST";
  rateBps: number;
  taxablePaise: string;
  amountPaise: string;
}

export interface QuotationPdfModel {
  organization: PdfOrganization;
  number: string;
  versionNo: number;
  quoteDate: string;
  validUntil: string | null;
  customerName: string;
  customerPhone: string | null;
  trip: {
    title: string;
    destinations: string[];
    travelStart: string | null;
    travelEnd: string | null;
    nights: number;
    adults: number;
    childAges: number[];
    infants: number;
    summary: string | null;
  };
  days: PdfDay[];
  inclusions: string[];
  exclusions: string[];
  termsText: string | null;
  paymentTermsText: string | null;
  notesToCustomer: string | null;
  pricing: {
    lines: PdfPricingLine[];
    taxSummary: PdfTaxRow[];
    sellExTaxPaise: string;
    customerTaxPaise: string;
    grandTotalPaise: string;
    estimate: boolean;
    tcs: { applies: boolean; rateBps: number | null };
  };
}

function mapItem(
  item: QuotationCustomerView["itinerary"]["days"][number]["items"][number],
): PdfItem {
  switch (item.kind) {
    case "HOTEL_STAY":
      return {
        kind: "HOTEL_STAY",
        hotelName: item.hotel.name,
        city: item.hotel.city,
        starCategory: starLabel(item.hotel.starCategory),
        nights: item.nights,
        rooms: item.rooms,
        mealPlan: mealPlanLabel(item.mealPlan),
        roomDescription: item.roomDescription,
      };
    case "VEHICLE":
      return {
        kind: "VEHICLE",
        vehicleName: item.vehicle.name,
        vehicleType: vehicleTypeLabel(item.vehicle.vehicleType),
        seats: item.vehicle.seats,
        description: item.description,
      };
    case "ACTIVITY":
      return { kind: "ACTIVITY", title: item.title, description: item.description };
    case "NOTE":
      return { kind: "NOTE", description: item.description };
  }
}

/**
 * Builds the PDF model of one approved version. `customerName` is the version's stored name (the
 * customer view carries it); `customerPhone` is the customer's primary number or null.
 */
export function buildQuotationPdfModel(
  view: QuotationCustomerView,
  organization: PdfOrganization,
  customerPhone: string | null,
): QuotationPdfModel {
  const it = view.itinerary;
  return {
    organization: {
      legalName: organization.legalName,
      tradeName: organization.tradeName,
      contactPhone: organization.contactPhone,
      contactEmail: organization.contactEmail,
      website: organization.website,
    },
    number: view.number,
    versionNo: view.versionNo,
    quoteDate: view.quoteDate,
    validUntil: view.validUntil,
    customerName: view.customerName,
    customerPhone,
    trip: {
      title: it.title,
      destinations: [...it.destinations],
      travelStart: it.travelStart,
      travelEnd: it.travelEnd,
      nights: it.nights,
      adults: it.adults,
      childAges: [...it.childAges],
      infants: it.infants,
      summary: it.summary,
    },
    days: it.days.map((d) => ({
      dayNo: d.dayNo,
      date: d.date,
      title: d.title,
      description: d.description,
      overnightCity: d.overnightCity,
      items: d.items.map(mapItem),
    })),
    inclusions: [...view.inclusions],
    exclusions: [...view.exclusions],
    termsText: view.termsText,
    paymentTermsText: view.paymentTermsText,
    notesToCustomer: view.notesToCustomer,
    pricing: {
      lines: view.pricing.lines.map((l) => ({
        description: l.description,
        quantity: l.quantity,
        sellExTaxPaise: l.sellExTaxPaise,
      })),
      taxSummary: view.pricing.taxSummary.map((t) => ({
        component: t.component,
        rateBps: t.rateBps,
        taxablePaise: t.taxablePaise,
        amountPaise: t.amountPaise,
      })),
      sellExTaxPaise: view.pricing.totals.sellExTaxPaise,
      customerTaxPaise: view.pricing.totals.customerTaxPaise,
      grandTotalPaise: view.pricing.totals.grandTotalPaise,
      estimate: view.pricing.estimate,
      tcs: {
        applies: view.pricing.tcs.status === "COLLECTED_ON_RECEIPT",
        rateBps: view.pricing.tcs.rateBps,
      },
    },
  };
}
