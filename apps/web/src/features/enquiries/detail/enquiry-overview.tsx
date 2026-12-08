import { hasPermission, permissionKey, type EnquiryDetail } from "@ghar/contracts";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { displayPhone, SOURCE_LABELS } from "@/features/customers/labels";
import { formatDate, formatDateTime } from "@/lib/format-date";
import { formatPaiseInr } from "../money";
import { LOST_REASON_LABELS, TRIP_TYPE_LABELS, isLostReason } from "../labels";
import { destinationsText, travellersText, tripDatesText } from "../trip-text";

const NOT_RECORDED = "Not recorded";

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="text-sm text-foreground">{children}</dd>
    </div>
  );
}

/**
 * Customer summary and trip summary. The customer's phone is shown for calling or WhatsApp; the link to
 * the full customer record appears only with customers.view (the API checks it on that page anyway).
 */
export function EnquiryOverview({ enquiry }: { enquiry: EnquiryDetail }) {
  const user = useAuthenticatedUser();
  const canOpenCustomer = hasPermission(user, permissionKey("customers", "view"));
  return (
    <div className="space-y-6">
      <dl className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
        <Item label="Customer">
          {canOpenCustomer ? (
            <Link
              to={`/sales/customers/${enquiry.customer.id}`}
              className="text-accent hover:underline"
            >
              {enquiry.customer.displayName}
            </Link>
          ) : (
            enquiry.customer.displayName
          )}
        </Item>
        <Item label="Phone">{displayPhone(enquiry.customer.phoneE164)}</Item>
        <Item label="Owner">{enquiry.owner.name}</Item>
        <Item label="Created">
          {formatDate(enquiry.createdAt)}
          {enquiry.createdBy ? `, by ${enquiry.createdBy.name}` : ""}
        </Item>
        <Item label="Last updated">{formatDateTime(enquiry.updatedAt)}</Item>
        <Item label="Source">{enquiry.source ? SOURCE_LABELS[enquiry.source] : NOT_RECORDED}</Item>
      </dl>
      <dl className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
        <Item label="Destinations">{destinationsText(enquiry.destinations)}</Item>
        <Item label="Trip type">{TRIP_TYPE_LABELS[enquiry.tripType]}</Item>
        <Item label="Starting city">{enquiry.startingCity ?? NOT_RECORDED}</Item>
        <Item label="Dates">
          {tripDatesText(enquiry)}
          {enquiry.flexibleDates ? " (flexible)" : ""}
        </Item>
        <Item label="Travellers">{travellersText(enquiry)}</Item>
        <Item label="Budget">
          {enquiry.budgetPaise === null ? NOT_RECORDED : formatPaiseInr(enquiry.budgetPaise)}
        </Item>
        {enquiry.status === "LOST" ? (
          <Item label="Lost because">
            {isLostReason(enquiry.lostReason)
              ? LOST_REASON_LABELS[enquiry.lostReason]
              : NOT_RECORDED}
          </Item>
        ) : null}
      </dl>
      <div className="grid gap-6 sm:grid-cols-2">
        <section aria-labelledby="enquiry-requirements-heading" className="space-y-2">
          <h2 id="enquiry-requirements-heading" className="text-sm font-semibold text-foreground">
            Requirements
          </h2>
          <p className="whitespace-pre-line text-sm text-foreground">
            {enquiry.requirements ?? NOT_RECORDED}
          </p>
        </section>
        <section aria-labelledby="enquiry-remarks-heading" className="space-y-2">
          <h2 id="enquiry-remarks-heading" className="text-sm font-semibold text-foreground">
            Internal remarks
          </h2>
          <p className="whitespace-pre-line text-sm text-foreground">
            {enquiry.remarks ?? NOT_RECORDED}
          </p>
        </section>
      </div>
    </div>
  );
}
