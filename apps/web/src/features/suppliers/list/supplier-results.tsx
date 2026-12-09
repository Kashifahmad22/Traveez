import type { SupplierSummary } from "@ghar/contracts";
import { Link } from "react-router";
import { Badge } from "@/components/ui/badge";
import { formatDate } from "@/lib/format-date";
import { CATEGORY_LABELS, gstBadge } from "../labels";
import { displayPhone } from "@/features/customers/labels";

export interface SupplierResultsProps {
  suppliers: readonly SupplierSummary[];
  detailPath: (supplierId: string) => string;
  /** The other-suppliers list shows the category column; hotel and transport need not. */
  showCategory: boolean;
}

function StatusBadges({ supplier }: { supplier: SupplierSummary }) {
  const gst = gstBadge(supplier);
  return (
    <span className="flex flex-wrap gap-1">
      {supplier.archived ? <Badge tone="danger">Archived</Badge> : null}
      <Badge tone={gst.tone}>{gst.text}</Badge>
    </span>
  );
}

/** Desktop table. Every value is shown exactly as the server sent it. */
export function SupplierTable({ suppliers, detailPath, showCategory }: SupplierResultsProps) {
  return (
    <div className="overflow-x-auto rounded-md border border-border">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Suppliers</caption>
        <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              Name
            </th>
            {showCategory ? (
              <th scope="col" className="px-3 py-2 font-medium">
                Category
              </th>
            ) : null}
            <th scope="col" className="px-3 py-2 font-medium">
              Contact
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              City
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              GST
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
          {suppliers.map((supplier) => (
            <tr key={supplier.id} className="border-t border-border align-top">
              <td className="px-3 py-2">
                <Link
                  to={detailPath(supplier.id)}
                  className="font-medium text-accent hover:underline"
                >
                  {supplier.name}
                </Link>
              </td>
              {showCategory ? (
                <td className="px-3 py-2">{CATEGORY_LABELS[supplier.category]}</td>
              ) : null}
              <td className="px-3 py-2">
                {supplier.contactName ?? "—"}
                {supplier.phoneE164 ? (
                  <span className="block text-muted-foreground">
                    {displayPhone(supplier.phoneE164)}
                  </span>
                ) : null}
              </td>
              <td className="px-3 py-2">{supplier.city ?? "—"}</td>
              <td className="px-3 py-2">
                <StatusBadges supplier={supplier} />
              </td>
              <td className="px-3 py-2">{supplier.owner.name}</td>
              <td className="px-3 py-2">{formatDate(supplier.updatedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Mobile list: one card per supplier, the name is the link. */
export function SupplierCards({ suppliers, detailPath, showCategory }: SupplierResultsProps) {
  return (
    <ul className="space-y-3">
      {suppliers.map((supplier) => (
        <li key={supplier.id} className="rounded-md border border-border bg-surface p-4">
          <Link to={detailPath(supplier.id)} className="font-medium text-accent hover:underline">
            {supplier.name}
          </Link>
          <div className="mt-2 flex flex-wrap gap-1">
            {showCategory ? <Badge>{CATEGORY_LABELS[supplier.category]}</Badge> : null}
            <StatusBadges supplier={supplier} />
          </div>
          <p className="mt-2 text-sm text-muted-foreground">
            {[supplier.contactName, supplier.city].filter(Boolean).join(" · ") || "No contact yet"}
          </p>
          <p className="text-xs text-muted-foreground">
            Owner: {supplier.owner.name} · Updated {formatDate(supplier.updatedAt)}
          </p>
        </li>
      ))}
    </ul>
  );
}
