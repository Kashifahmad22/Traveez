import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { BookingService, BookingServiceList } from "@ghar/contracts";
import { useEffect, useState } from "react";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Button } from "@/components/ui/button";
import { ME_QUERY_KEY } from "@/features/auth/me-query";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { isApiError } from "@/lib/api/errors";
import { bookingKeys } from "../query-keys";
import { bookingServicesApi } from "./booking-services-api";
import { AddServiceDialog } from "./add-service-dialog";
import { EditServiceDialog } from "./edit-service-dialog";
import { ConfirmServiceDialog, ReasonMoveDialog } from "./move-dialogs";
import { canListSupplierFamily, familyOfService } from "./permissions";
import { NewBillDialog } from "@/features/supplier-bills/dialogs/new-bill-dialog";
import { canCreateSupplierBill } from "@/features/supplier-bills/permissions";
import { ServiceRow } from "./service-row";
import { ServiceWriteAlert } from "./service-write-alert";
import { SERVICES_REFUSED_MESSAGE } from "./messages";
import { transitionNotice } from "./labels";
import { serviceSummaryLine } from "./summary";
import type { MoveTarget, ServiceDialog } from "./types";
import { useServiceWrite } from "./use-service-write";

/**
 * Supplier confirmations of one booking (BOOK-002, D-090). The parent renders it only with operations.view. A 404
 * renders nothing (the page's own not-found copy covers it). Moves, edits and adds follow the API's
 * allowedTransitions, canEdit and canAdd; nothing here computes a status or a total.
 */
export function BookingServicesSection({
  bookingId,
  bookingNumber,
}: {
  bookingId: string;
  /** The booking's number, shown in the New supplier bill dialog opened from a service. */
  bookingNumber: string;
}) {
  const query = useQuery({
    queryKey: bookingKeys.services(bookingId),
    queryFn: ({ signal }) => bookingServicesApi.list(bookingId, signal),
  });
  const error = query.error;
  if (isApiError(error) && error.status === 404) return null;
  const refused = isApiError(error) && error.status === 403;

  return (
    <section aria-labelledby="services-heading" className="space-y-4">
      <h2 id="services-heading" className="text-lg font-semibold text-foreground">
        Supplier confirmations
      </h2>
      {query.isPending ? <LoadingState label="Loading supplier confirmations" /> : null}
      {refused ? <RefusedNote /> : null}
      {query.isError && !refused ? (
        <ApiErrorView error={error} onRetry={() => void query.refetch()} />
      ) : null}
      {query.data ? (
        <ServicesBody bookingId={bookingId} bookingNumber={bookingNumber} list={query.data} />
      ) : null}
    </section>
  );
}

/** The server refused the list (permissions changed). Grants are re-read so the rest of the app follows. */
function RefusedNote() {
  const queryClient = useQueryClient();
  useEffect(() => {
    void queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
  }, [queryClient]);
  return <p className="text-sm text-muted-foreground">{SERVICES_REFUSED_MESSAGE}</p>;
}

function ServicesBody({
  bookingId,
  bookingNumber,
  list,
}: {
  bookingId: string;
  bookingNumber: string;
  list: BookingServiceList;
}) {
  const user = useAuthenticatedUser();
  const [dialog, setDialog] = useState<ServiceDialog | null>(null);
  const [notice, setNotice] = useState<string | undefined>();
  const services = list.services;

  const move = useServiceWrite(
    bookingId,
    (vars: { service: BookingService; to: MoveTarget }) =>
      bookingServicesApi.changeStatus(bookingId, vars.service.id, {
        expectedVersion: vars.service.version,
        status: vars.to,
      }),
    (vars) => setNotice(transitionNotice(vars.service.status, vars.to)),
  );

  const open = (next: ServiceDialog) => {
    setNotice(undefined);
    setDialog(next);
  };
  const close = () => setDialog(null);
  const done = (message: string) => {
    setDialog(null);
    setNotice(message);
  };
  const runMove = (service: BookingService, to: MoveTarget) => {
    setNotice(undefined);
    move.mutate({ service, to });
  };

  const active =
    dialog && "serviceId" in dialog ? services.find((s) => s.id === dialog.serviceId) : undefined;
  const activeFamily = active ? familyOfService(active) : undefined;
  const canRecordBill = canCreateSupplierBill(user);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-medium text-foreground">{serviceSummaryLine(list.summary)}</p>
        {list.canAdd ? (
          <Button type="button" variant="outline" onClick={() => open({ kind: "add" })}>
            Add service
          </Button>
        ) : null}
      </div>

      {notice ? (
        <p role="status" className="rounded-md bg-muted p-3 text-sm text-foreground">
          {notice}
        </p>
      ) : null}
      {move.isError ? <ServiceWriteAlert error={move.error} bookingId={bookingId} /> : null}

      {services.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No services yet. Services appear here when the booking is created from an accepted
          quotation, or when one is added by hand.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table aria-label="Booking services" className="w-full min-w-[56rem] text-left text-sm">
            <thead className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              <tr>
                <th scope="col" className="px-2 py-2">
                  Line
                </th>
                <th scope="col" className="px-2 py-2">
                  Category
                </th>
                <th scope="col" className="px-2 py-2">
                  Description
                </th>
                <th scope="col" className="px-2 py-2">
                  Qty
                </th>
                <th scope="col" className="px-2 py-2">
                  Status
                </th>
                <th scope="col" className="px-2 py-2">
                  Confirmation reference
                </th>
                <th scope="col" className="px-2 py-2">
                  Supplier
                </th>
                <th scope="col" className="px-2 py-2">
                  Service dates
                </th>
              </tr>
            </thead>
            {services.map((service) => (
              <ServiceRow
                key={service.id}
                service={service}
                busy={move.isPending}
                canRecordBill={canRecordBill}
                onDialog={open}
                onMove={runMove}
              />
            ))}
          </table>
        </div>
      )}

      {dialog?.kind === "add" ? (
        <AddServiceDialog
          bookingId={bookingId}
          onClose={close}
          onDone={() => done("Service added.")}
        />
      ) : null}
      {active && dialog?.kind === "edit" && activeFamily ? (
        <EditServiceDialog
          bookingId={bookingId}
          service={active}
          supplierFamily={activeFamily}
          supplierEditable={canListSupplierFamily(user, activeFamily)}
          onClose={close}
          onDone={() => done("Service updated.")}
        />
      ) : null}
      {active && dialog?.kind === "bill" ? (
        <NewBillDialog prefill={{ bookingId, bookingNumber, service: active }} onClose={close} />
      ) : null}
      {active && dialog?.kind === "confirm" ? (
        <ConfirmServiceDialog
          bookingId={bookingId}
          service={active}
          onClose={close}
          onDone={done}
        />
      ) : null}
      {active && (dialog?.kind === "failed" || dialog?.kind === "cancelled") ? (
        <ReasonMoveDialog
          bookingId={bookingId}
          service={active}
          to={dialog.kind === "failed" ? "FAILED" : "CANCELLED"}
          onClose={close}
          onDone={done}
        />
      ) : null}
    </div>
  );
}
