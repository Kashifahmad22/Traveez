import { Link } from "react-router";
import type { CustomerSummary } from "@ghar/contracts";
import { Badge } from "@/components/ui/badge";
import { formatDate } from "@/lib/format-date";
import { LIFECYCLE_LABELS, TYPE_LABELS, displayPhone } from "../labels";

const LINK_CLASS =
  "font-medium text-accent underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring";

/** One customer's status badges (archived and lifecycle). Shared by the table, cards and detail. */
export function CustomerBadges({
  customer,
}: {
  customer: Pick<CustomerSummary, "archived" | "lifecycle">;
}) {
  return (
    <span className="inline-flex flex-wrap gap-1">
      {customer.archived ? <Badge tone="warning">Archived</Badge> : null}
      <Badge tone="neutral">{LIFECYCLE_LABELS[customer.lifecycle]}</Badge>
    </span>
  );
}

/** Desktop list: a real table with a caption, so screen readers get the columns. */
export function CustomerTable({ customers }: { customers: readonly CustomerSummary[] }) {
  return (
    <div className="overflow-x-auto rounded-md border border-border bg-surface">
      <table className="w-full min-w-[760px] text-left text-sm">
        <caption className="sr-only">Customers</caption>
        <thead className="bg-muted text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              Name
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Type
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Phone
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              City
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Owner
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Status
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Updated
            </th>
          </tr>
        </thead>
        <tbody>
          {customers.map((customer) => (
            <tr key={customer.id} className="border-t border-border">
              <td className="px-3 py-2">
                <Link to={`/sales/customers/${customer.id}`} className={LINK_CLASS}>
                  {customer.displayName}
                </Link>
              </td>
              <td className="px-3 py-2">{TYPE_LABELS[customer.type]}</td>
              <td className="px-3 py-2 whitespace-nowrap">{displayPhone(customer.phoneE164)}</td>
              <td className="px-3 py-2">{customer.city ?? "—"}</td>
              <td className="px-3 py-2">{customer.owner.name}</td>
              <td className="px-3 py-2">
                <CustomerBadges customer={customer} />
              </td>
              <td className="px-3 py-2 whitespace-nowrap">{formatDate(customer.updatedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Mobile list: one card per customer, each name is the link. */
export function CustomerCards({ customers }: { customers: readonly CustomerSummary[] }) {
  return (
    <ul aria-label="Customers" className="space-y-3">
      {customers.map((customer) => (
        <li key={customer.id} className="rounded-md border border-border bg-surface p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <Link to={`/sales/customers/${customer.id}`} className={LINK_CLASS}>
              {customer.displayName}
            </Link>
            <CustomerBadges customer={customer} />
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {TYPE_LABELS[customer.type]} · {displayPhone(customer.phoneE164)}
            {customer.city ? ` · ${customer.city}` : ""}
          </p>
          <p className="mt-1 text-sm">Owner: {customer.owner.name}</p>
        </li>
      ))}
    </ul>
  );
}
