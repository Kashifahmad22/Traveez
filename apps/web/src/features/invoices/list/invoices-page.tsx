import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router";
import { ErrorState } from "@/components/states/error-state";
import { LoadingState } from "@/components/states/loading-state";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { ListPagination } from "@/features/catalog/shared/list-pagination";
import { isApiError } from "@/lib/api/errors";
import {
  INVOICE_PAGE_SIZE,
  invoicesApi,
  type InvoiceListFilters,
  type InvoiceStatus,
} from "../api/invoices-api";
import { INVOICE_STATUS_FILTER_OPTIONS, INVOICE_STATUS_LABELS } from "../labels";
import { invoiceReadMessage } from "../messages";
import { invoiceKeys } from "../query-keys";
import { InvoiceTable } from "./invoice-table";

const STATUSES: readonly string[] = INVOICE_STATUS_FILTER_OPTIONS;

/** Reads the filters from the URL, so a filtered list survives the trip to an invoice and back. */
export function invoiceFiltersFromParams(params: URLSearchParams): InvoiceListFilters {
  const status = params.get("status");
  const page = Number(params.get("page") ?? "1");
  return {
    page: Number.isInteger(page) && page >= 1 ? page : 1,
    status: status && STATUSES.includes(status) ? (status as InvoiceStatus) : undefined,
  };
}

/** Invoices (FIN-004): the status filter, pagination, and the rows as the API returned them. */
export function InvoicesPage() {
  const [params, setParams] = useSearchParams();
  const filters = invoiceFiltersFromParams(params);
  const query = useQuery({
    queryKey: invoiceKeys.list(filters),
    queryFn: ({ signal }) => invoicesApi.list(filters, signal),
  });

  const update = (next: Partial<InvoiceListFilters>) => {
    const merged = { ...filters, ...next };
    const out = new URLSearchParams();
    if (merged.status) out.set("status", merged.status);
    if (merged.page > 1) out.set("page", String(merged.page));
    setParams(out);
  };

  const result = query.data;
  return (
    <section aria-labelledby="invoices-heading" className="space-y-4">
      <h1 id="invoices-heading" className="text-2xl font-semibold text-foreground">
        Invoices
      </h1>

      <div className="flex flex-wrap items-end gap-4">
        <div className="space-y-2">
          <Label htmlFor="invoices-status">Status</Label>
          <Select
            id="invoices-status"
            value={filters.status ?? ""}
            onChange={(event) =>
              update({
                status: event.target.value ? (event.target.value as InvoiceStatus) : undefined,
                page: 1,
              })
            }
          >
            <option value="">All statuses</option>
            {INVOICE_STATUS_FILTER_OPTIONS.map((status) => (
              <option key={status} value={status}>
                {INVOICE_STATUS_LABELS[status]}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {query.isPending ? <LoadingState label="Loading invoices" /> : null}
      {query.isError ? (
        <ErrorState
          message={invoiceReadMessage(query.error, "list")}
          correlationId={isApiError(query.error) ? query.error.correlationId : undefined}
          onRetry={() => void query.refetch()}
        />
      ) : null}
      {result && result.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {filters.status ? "No invoices match this filter." : "No invoices yet."}
        </p>
      ) : null}
      {result && result.items.length > 0 ? (
        <>
          <InvoiceTable invoices={result.items} />
          <ListPagination
            page={result.page}
            total={result.total}
            pageSize={INVOICE_PAGE_SIZE}
            shown={result.items.length}
            onPage={(page) => update({ page })}
          />
        </>
      ) : null}
    </section>
  );
}
