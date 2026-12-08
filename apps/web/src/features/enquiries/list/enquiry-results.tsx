import type { EnquirySummary } from "@ghar/contracts";
import { Link } from "react-router";
import { Badge } from "@/components/ui/badge";
import { formatDate } from "@/lib/format-date";
import { PRIORITY_LABELS, STATUS_LABELS, statusTone } from "../labels";
import { destinationsText, travellersText, tripDatesText } from "../trip-text";

const LINK_CLASS =
  "font-medium text-accent underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring";

/** Status and priority badges, shared by the table, the cards and the detail page. */
export function EnquiryBadges({
  enquiry,
}: {
  enquiry: Pick<EnquirySummary, "status" | "priority" | "archived">;
}) {
  return (
    <span className="inline-flex flex-wrap gap-1">
      {enquiry.archived ? <Badge tone="warning">Archived</Badge> : null}
      <Badge tone={statusTone(enquiry.status)}>{STATUS_LABELS[enquiry.status]}</Badge>
      {enquiry.priority === "HIGH" || enquiry.priority === "URGENT" ? (
        <Badge tone="danger">{PRIORITY_LABELS[enquiry.priority]}</Badge>
      ) : (
        <Badge tone="neutral">{PRIORITY_LABELS[enquiry.priority]}</Badge>
      )}
    </span>
  );
}

/** Desktop list: a real table with a caption, so screen readers get the columns. */
export function EnquiryTable({ enquiries }: { enquiries: readonly EnquirySummary[] }) {
  return (
    <div className="overflow-x-auto rounded-md border border-border bg-surface">
      <table className="w-full min-w-[860px] text-left text-sm">
        <caption className="sr-only">Enquiries</caption>
        <thead className="bg-muted text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              Customer
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Destinations
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Dates
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Travellers
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Status
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Owner
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Updated
            </th>
          </tr>
        </thead>
        <tbody>
          {enquiries.map((enquiry) => (
            <tr key={enquiry.id} className="border-t border-border align-top">
              <td className="px-3 py-2">
                <Link to={`/sales/enquiries/${enquiry.id}`} className={LINK_CLASS}>
                  {enquiry.customer.displayName}
                </Link>
              </td>
              <td className="px-3 py-2">{destinationsText(enquiry.destinations)}</td>
              <td className="px-3 py-2">{tripDatesText(enquiry)}</td>
              <td className="px-3 py-2">{travellersText(enquiry)}</td>
              <td className="px-3 py-2">
                <EnquiryBadges enquiry={enquiry} />
              </td>
              <td className="px-3 py-2">{enquiry.owner.name}</td>
              <td className="px-3 py-2 whitespace-nowrap">{formatDate(enquiry.updatedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Mobile list: one card per enquiry, the customer name is the link. */
export function EnquiryCards({ enquiries }: { enquiries: readonly EnquirySummary[] }) {
  return (
    <ul aria-label="Enquiries" className="space-y-3">
      {enquiries.map((enquiry) => (
        <li key={enquiry.id} className="rounded-md border border-border bg-surface p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <Link to={`/sales/enquiries/${enquiry.id}`} className={LINK_CLASS}>
              {enquiry.customer.displayName}
            </Link>
            <EnquiryBadges enquiry={enquiry} />
          </div>
          <p className="mt-1 text-sm text-foreground">{destinationsText(enquiry.destinations)}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {tripDatesText(enquiry)} · {travellersText(enquiry)}
          </p>
          <p className="mt-1 text-sm">
            Owner: {enquiry.owner.name} · Updated {formatDate(enquiry.updatedAt)}
          </p>
        </li>
      ))}
    </ul>
  );
}
