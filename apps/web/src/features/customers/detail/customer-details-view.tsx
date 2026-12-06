import type { CustomerDetail } from "@ghar/contracts";
import type { ReactNode } from "react";
import { formatDate, formatDateTime } from "@/lib/format-date";
import { SOURCE_LABELS, TYPE_LABELS, displayPhone } from "../labels";

const NOT_RECORDED = "Not recorded";

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="text-sm text-foreground">{children}</dd>
    </div>
  );
}

/** Every field the contract returns for one customer. Null optional values say "Not recorded". */
export function CustomerDetailsView({ customer }: { customer: CustomerDetail }) {
  return (
    <dl className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
      <Item label="Type">{TYPE_LABELS[customer.type]}</Item>
      <Item label="Owner">{customer.owner.name}</Item>
      <Item label="Primary phone">{displayPhone(customer.phoneE164)}</Item>
      <Item label="Alternate phones">
        {customer.alternatePhones.length === 0 ? (
          NOT_RECORDED
        ) : (
          <ul className="space-y-1">
            {customer.alternatePhones.map((phone) => (
              <li key={phone}>{displayPhone(phone)}</li>
            ))}
          </ul>
        )}
      </Item>
      <Item label="Email">{customer.email ?? NOT_RECORDED}</Item>
      <Item label="City">{customer.city ?? NOT_RECORDED}</Item>
      <Item label="Country">{customer.country}</Item>
      <Item label="GST state code">{customer.stateCode ?? NOT_RECORDED}</Item>
      <Item label="GSTIN">{customer.gstin ?? NOT_RECORDED}</Item>
      <Item label="Source">{customer.source ? SOURCE_LABELS[customer.source] : NOT_RECORDED}</Item>
      <Item label="Tags">{customer.tags.length > 0 ? customer.tags.join(", ") : NOT_RECORDED}</Item>
      <Item label="Created">
        {formatDate(customer.createdAt)}
        {customer.createdBy ? `, by ${customer.createdBy.name}` : ""}
      </Item>
      <Item label="Last updated">{formatDateTime(customer.updatedAt)}</Item>
    </dl>
  );
}
