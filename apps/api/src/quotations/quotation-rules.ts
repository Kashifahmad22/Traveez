/**
 * Pure quotation rules (QUO-001-BE, D-076): approval reasons of a priced result and the pre-filled lines
 * of a new version. No I/O, so the rules are unit-tested directly (test/quotations-rules.spec.ts).
 */
import type { APPROVAL_REASONS } from "@ghar/contracts";
import { type PricingLineCategory } from "@ghar/contracts";
import type { ItineraryDetailRow } from "../itineraries/itinerary-views";

export type ApprovalReason = (typeof APPROVAL_REASONS)[number];

/** One day of the itinerary as the quotation reads it (ENG-2 detail row). */
export type ItineraryDay = ItineraryDetailRow["days"][number];

/** A line of a new version before pricing (the line row id and sort order are added on write). */
export interface PrefilledLine {
  category: PricingLineCategory;
  description: string;
  quantity: number;
}

const BP = 10_000n;

/** Approval reasons of a priced result (D-021 subset). Exact integer comparisons; no rounding. */
export function approvalReasonsOf(
  totals: {
    listPricePaise: bigint;
    discountPaise: bigint;
    sellExTaxPaise: bigint;
    marginPaise: bigint;
  },
  maxDiscountBps: number,
  marginFloorBps: number,
): ApprovalReason[] {
  const reasons: ApprovalReason[] = [];
  if (totals.discountPaise * BP > BigInt(maxDiscountBps) * totals.listPricePaise) {
    reasons.push("DISCOUNT_ABOVE_LIMIT");
  }
  const floor = BigInt(marginFloorBps);
  const belowFloor =
    totals.sellExTaxPaise > 0n
      ? totals.marginPaise * BP < floor * totals.sellExTaxPaise
      : totals.marginPaise < 0n;
  if (belowFloor) reasons.push("BELOW_MARGIN_FLOOR");
  return reasons;
}

/** Line rows of a new version, pre-filled from the itinerary's days and items (unpriced). */
export function prefillLines(days: readonly ItineraryDay[]): PrefilledLine[] {
  const out: PrefilledLine[] = [];
  for (const day of days) {
    for (const item of day.items) {
      switch (item.kind) {
        case "HOTEL_STAY": {
          if (!item.hotel) throw new Error(`itinerary item ${item.id} has no hotel`);
          const nights = item.nights ?? 0;
          const rooms = item.rooms ?? 0;
          const meal = item.mealPlan ? `, ${item.mealPlan}` : "";
          out.push({
            category: "HOTEL",
            description: `${item.hotel.name}, ${nights} night(s), ${rooms} room(s)${meal}`,
            quantity: rooms * nights,
          });
          break;
        }
        case "VEHICLE": {
          if (!item.vehicle) throw new Error(`itinerary item ${item.id} has no vehicle`);
          out.push({ category: "TRANSPORT", description: item.vehicle.name, quantity: 1 });
          break;
        }
        case "ACTIVITY":
          out.push({ category: "ACTIVITY", description: item.title ?? "", quantity: 1 });
          break;
        case "NOTE":
          break;
      }
    }
  }
  return out;
}
