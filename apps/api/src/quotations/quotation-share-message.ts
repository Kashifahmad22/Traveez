/**
 * The prefilled WhatsApp message of a manual share (QUO-002-BE, D-077). Plain text, customer-safe: no
 * costs, margins, suppliers, internal ids or phone numbers. The only employee detail is the sender's
 * own name. Pure.
 */
import { formatIsoDate, formatPaise } from "./quotation-pdf-format";

export interface ShareMessageInput {
  customerName: string;
  number: string;
  versionNo: number;
  itineraryTitle: string;
  travelStart: string | null;
  travelEnd: string | null;
  grandTotalPaise: string;
  /** True while the tax figures are estimates (CA-pending rules). */
  estimate: boolean;
  validUntil: string | null;
  employeeName: string;
  tradeName: string;
}

export function buildWhatsappShareMessage(i: ShareMessageInput): string {
  const lines: string[] = [];
  lines.push(`Dear ${i.customerName},`, "");
  let about = `Please find our quotation ${i.number} (version ${i.versionNo}) for ${i.itineraryTitle}.`;
  if (i.travelStart !== null && i.travelEnd !== null) {
    about += ` Travel dates: ${formatIsoDate(i.travelStart)} to ${formatIsoDate(i.travelEnd)}.`;
  }
  lines.push(about);
  const estimateNote = i.estimate
    ? " (taxes are estimates and may change on the final invoice)"
    : "";
  lines.push(`Grand total: INR ${formatPaise(i.grandTotalPaise)}${estimateNote}.`);
  if (i.validUntil !== null) lines.push(`Valid until ${formatIsoDate(i.validUntil)}.`);
  lines.push("I am sending the quotation PDF in this chat.", "", i.employeeName, i.tradeName);
  return lines.join("\n");
}
