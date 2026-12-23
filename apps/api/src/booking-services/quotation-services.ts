/**
 * Creates the booking services of an accepted version (BOOK-002-BE, D-090). Called by conversion inside its
 * transaction: one PENDING QUOTATION service per supplier line in line order (SERVICE_FEE skipped), each with
 * its creation event. The lines come from the contract's `servicesFromQuotationLines`; the line number is the
 * stored sortOrder plus one (sortOrder starts at 0, the contract's lineNo starts at 1).
 */
import { servicesFromQuotationLines } from "@ghar/contracts";
import type { Tx } from "../db/prisma.service";

export interface AcceptedLine {
  sortOrder: number;
  category: string;
  description: string;
  quantity: number;
}

/** The service lines of an accepted version: SERVICE_FEE skipped, line number = sortOrder + 1, in line order. */
export function serviceLinesOf(lines: readonly AcceptedLine[]) {
  // Quotation lines are stored from sortOrder 0; service line numbers start at 1 (the contract's minimum).
  return servicesFromQuotationLines(lines.map((l) => ({ ...l, sortOrder: l.sortOrder + 1 })));
}

export async function createQuotationServices(
  tx: Tx,
  organizationId: string,
  bookingId: string,
  actorId: string,
  lines: readonly AcceptedLine[],
): Promise<number> {
  const services = serviceLinesOf(lines);
  for (const s of services) {
    const row = await tx.bookingService.create({
      data: {
        organizationId,
        bookingId,
        lineNo: s.lineNo,
        source: "QUOTATION",
        category: s.category,
        description: s.description,
        quantity: s.quantity,
        status: "PENDING",
        version: 1,
      },
      select: { id: true },
    });
    await tx.bookingServiceEvent.create({
      data: {
        organizationId,
        serviceId: row.id,
        fromStatus: null,
        toStatus: "PENDING",
        actorId,
      },
    });
  }
  return services.length;
}
