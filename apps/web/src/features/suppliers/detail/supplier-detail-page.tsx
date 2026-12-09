import { useQuery } from "@tanstack/react-query";
import { idSchema, type SupplierDetail, type SupplierFamily } from "@ghar/contracts";
import { useState, type ReactNode } from "react";
import { Link, useParams } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { NotFoundState } from "@/components/states/not-found-state";
import { Badge } from "@/components/ui/badge";
import { displayPhone } from "@/features/customers/labels";
import { formatDate } from "@/lib/format-date";
import { suppliersApi } from "../api/suppliers-api";
import { FAMILY_CONFIG } from "../family";
import { CATEGORY_LABELS, GST_STATUS_LABELS, gstBadge } from "../labels";
import { supplierKeys } from "../query-keys";
import { SupplierActions } from "./supplier-actions";

/**
 * One supplier of a family. A missing id, an id of another family, or an out-of-scope id all answer 404,
 * so they show the same not-found view. The directory holds no costs or rates, so none are shown here.
 */
export function SupplierDetailPage({ family }: { family: SupplierFamily }) {
  const { supplierId = "" } = useParams();
  const validId = idSchema.safeParse(supplierId).success;
  const detail = useQuery({
    queryKey: supplierKeys.detail(family, supplierId),
    queryFn: ({ signal }) => suppliersApi[family].get(supplierId, signal),
    enabled: validId,
  });

  if (!validId) return <NotFoundState />;
  if (detail.isPending) return <LoadingState label="Loading supplier" />;
  if (detail.isError) {
    return <ApiErrorView error={detail.error} onRetry={() => void detail.refetch()} />;
  }
  return <SupplierView family={family} supplier={detail.data} />;
}

function SupplierView({ family, supplier }: { family: SupplierFamily; supplier: SupplierDetail }) {
  const [notice, setNotice] = useState<string | undefined>();
  const { navPath, title } = FAMILY_CONFIG[family];
  const gst = gstBadge(supplier);

  return (
    <section className="max-w-5xl space-y-6" aria-labelledby="supplier-heading">
      <Link to={navPath} className="text-sm text-accent hover:underline">
        ← Back to {title.toLowerCase()}
      </Link>
      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h1 id="supplier-heading" className="text-2xl font-semibold text-foreground">
            {supplier.name}
          </h1>
          <Badge>{CATEGORY_LABELS[supplier.category]}</Badge>
          {supplier.archived ? <Badge tone="danger">Archived</Badge> : null}
          <Badge tone={gst.tone}>{gst.text}</Badge>
        </div>
        <p className="text-sm text-muted-foreground">Owner: {supplier.owner.name}</p>
      </header>

      <SupplierActions family={family} supplier={supplier} onNotice={setNotice} />
      {notice ? (
        <p role="status" className="text-sm text-success">
          {notice}
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <DetailSection title="Basics">
          <Item label="Category" value={CATEGORY_LABELS[supplier.category]} />
          <Item label="Legal name" value={supplier.legalName} />
          <Item label="Owner" value={supplier.owner.name} />
          <Item label="Created" value={formatDate(supplier.createdAt)} />
          <Item label="Last updated" value={formatDate(supplier.updatedAt)} />
        </DetailSection>

        <DetailSection title="Contact">
          <Item label="Contact person" value={supplier.contactName} />
          <Item
            label="Phone"
            value={supplier.phoneE164 ? displayPhone(supplier.phoneE164) : null}
          />
          <Item
            label="WhatsApp"
            value={supplier.whatsappE164 ? displayPhone(supplier.whatsappE164) : null}
          />
          <Item label="Email" value={supplier.email} />
        </DetailSection>

        <DetailSection title="Location" note="Location is not used for GST.">
          <Item label="City" value={supplier.city} />
          <Item label="State code (location)" value={supplier.stateCode} />
          <Item label="Country" value={supplier.country} />
        </DetailSection>

        <DetailSection title="GST registration">
          <Item label="GST status" value={GST_STATUS_LABELS[supplier.gstStatus]} />
          <Item label="GSTIN" value={supplier.gstin} />
          <Item label="Registered state (GST)" value={supplier.gstStateCode} />
          <Item label="Verification" value={gst.text} />
          <Item label="Verified registered state" value={supplier.verifiedGstStateCode} />
          <Item label="Verified by" value={verifiedByText(supplier)} />
        </DetailSection>

        <section
          aria-labelledby="supplier-notes-heading"
          className="space-y-3 rounded-md border border-border bg-surface p-4 lg:col-span-2"
        >
          <h2 id="supplier-notes-heading" className="text-base font-semibold text-foreground">
            Notes
          </h2>
          <p className="whitespace-pre-line text-sm text-foreground">
            {supplier.notes ?? "No notes."}
          </p>
        </section>
      </div>
    </section>
  );
}

function verifiedByText(supplier: SupplierDetail): string | null {
  if (supplier.gstVerification !== "VERIFIED" || !supplier.gstVerifiedBy) return null;
  const when = supplier.gstVerifiedAt ? ` on ${formatDate(supplier.gstVerifiedAt)}` : "";
  return `${supplier.gstVerifiedBy.name}${when}`;
}

function DetailSection({
  title,
  note,
  children,
}: {
  title: string;
  note?: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="space-y-3 rounded-md border border-border bg-surface p-4"
    >
      <h2 className="text-base font-semibold text-foreground">{title}</h2>
      {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
      <dl className="grid gap-3 sm:grid-cols-2">{children}</dl>
    </section>
  );
}

/** One label and value. A missing value reads "Not set", never a blank. */
function Item({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="text-sm text-foreground">{value ? value : "Not set"}</dd>
    </div>
  );
}
