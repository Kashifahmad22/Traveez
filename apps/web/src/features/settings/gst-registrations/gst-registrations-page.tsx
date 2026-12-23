import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { GstRegistration } from "@ghar/contracts";
import { ErrorState } from "@/components/states/error-state";
import { LoadingState } from "@/components/states/loading-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { invoiceReadMessage } from "@/features/invoices/messages";
import { isApiError } from "@/lib/api/errors";
import { gstRegistrationsApi, GST_REGISTRATIONS_KEY } from "./gst-api";
import { GstAddressDialog } from "./gst-address-dialog";
import { canEditGstRegistrations } from "./permissions";
import {
  registrationAddressLine,
  registrationLabel,
  registrationPeriod,
} from "./registration-label";

/**
 * GST registrations (Settings › Tax). Each registration shows its address, which invoices need: "No address yet"
 * until one is entered. Reading needs gst.view; saving an address needs gst.edit (cosmetic; the API decides).
 */
export function GstRegistrationsPage() {
  const user = useAuthenticatedUser();
  const canEdit = canEditGstRegistrations(user);
  const [editing, setEditing] = useState<GstRegistration | null>(null);
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const query = useQuery({
    queryKey: GST_REGISTRATIONS_KEY,
    queryFn: ({ signal }) => gstRegistrationsApi.list(signal),
  });

  return (
    <section aria-labelledby="gst-heading" className="max-w-3xl space-y-4">
      <h1 id="gst-heading" className="text-2xl font-semibold text-foreground">
        GST registrations
      </h1>
      <p className="text-sm text-muted-foreground">
        Invoices are issued by the default registration in force on the invoice date, and need its
        address.
      </p>

      {notice ? (
        <p role="status" className="rounded-md bg-muted p-3 text-sm text-foreground">
          {notice}
        </p>
      ) : null}

      {query.isPending ? <LoadingState label="Loading GST registrations" /> : null}
      {query.isError ? (
        <ErrorState
          message={invoiceReadMessage(query.error, "list")}
          correlationId={isApiError(query.error) ? query.error.correlationId : undefined}
          onRetry={() => void query.refetch()}
        />
      ) : null}
      {query.data && query.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">No GST registrations yet.</p>
      ) : null}
      {query.data && query.data.length > 0 ? (
        <ul className="space-y-3">
          {query.data.map((registration) => (
            <RegistrationItem
              key={registration.id}
              registration={registration}
              canEdit={canEdit}
              onEdit={() => setEditing(registration)}
            />
          ))}
        </ul>
      ) : null}

      {editing ? (
        <GstAddressDialog
          registration={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setNotice("Address saved.");
          }}
        />
      ) : null}
    </section>
  );
}

function RegistrationItem({
  registration,
  canEdit,
  onEdit,
}: {
  registration: GstRegistration;
  canEdit: boolean;
  onEdit: () => void;
}) {
  const address = registrationAddressLine(registration);
  return (
    <li className="space-y-2 rounded-md border border-border p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-foreground">{registrationLabel(registration)}</span>
        <Badge tone="neutral">
          {registration.registrationType === "REGULAR" ? "Regular" : registration.registrationType}
        </Badge>
        {registration.isDefault ? <Badge tone="info">Default</Badge> : null}
      </div>
      <p className="text-sm text-muted-foreground">{registrationPeriod(registration)}</p>
      <p className="text-sm">
        <span className="text-muted-foreground">Address: </span>
        {address ?? "No address yet — invoices need one."}
      </p>
      {canEdit ? (
        <Button type="button" variant="outline" onClick={onEdit}>
          {address ? "Change address" : "Set address"}
        </Button>
      ) : null}
    </li>
  );
}
