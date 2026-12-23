import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useSearchParams } from "react-router";
import type { SupplierBillStatus } from "@ghar/contracts";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { ErrorState } from "@/components/states/error-state";
import { LoadingState } from "@/components/states/loading-state";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { ListPagination } from "@/features/catalog/shared/list-pagination";
import { isApiError } from "@/lib/api/errors";
import { BILL_PAGE_SIZE, supplierBillsApi, type BillListFilters } from "../api/supplier-bills-api";
import { BILL_STATUS_FILTER_OPTIONS, BILL_STATUS_LABELS } from "../labels";
import { billReadMessage } from "../messages";
import { canCreateSupplierBill } from "../permissions";
import { supplierBillKeys } from "../query-keys";
import { NewBillDialog } from "../dialogs/new-bill-dialog";
import { BillTable } from "./bill-table";

const STATUSES: readonly string[] = BILL_STATUS_FILTER_OPTIONS;

/** Reads the list filters from the URL, so a filtered list survives the trip to a bill and back. */
export function filtersFromParams(params: URLSearchParams): BillListFilters {
  const status = params.get("status");
  const page = Number(params.get("page") ?? "1");
  return {
    page: Number.isInteger(page) && page >= 1 ? page : 1,
    status: status && STATUSES.includes(status) ? (status as SupplierBillStatus) : undefined,
    overdue: params.get("overdue") === "true" ? true : undefined,
  };
}

/** Supplier bills (FIN-008): filters, pagination, and the New bill dialog for finance.create. */
export function SupplierBillsPage() {
  const user = useAuthenticatedUser();
  const [params, setParams] = useSearchParams();
  const filters = filtersFromParams(params);
  const [creating, setCreating] = useState(false);
  const query = useQuery({
    queryKey: supplierBillKeys.list(filters),
    queryFn: ({ signal }) => supplierBillsApi.list(filters, signal),
  });

  const update = (next: Partial<BillListFilters>) => {
    const merged = { ...filters, ...next };
    const out = new URLSearchParams();
    if (merged.status) out.set("status", merged.status);
    if (merged.overdue) out.set("overdue", "true");
    if (merged.page > 1) out.set("page", String(merged.page));
    setParams(out);
  };

  const result = query.data;
  return (
    <section aria-labelledby="supplier-bills-heading" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 id="supplier-bills-heading" className="text-2xl font-semibold text-foreground">
          Supplier bills
        </h1>
        {canCreateSupplierBill(user) ? (
          <Button type="button" onClick={() => setCreating(true)}>
            New bill
          </Button>
        ) : null}
      </div>

      <div className="flex flex-wrap items-end gap-4">
        <div className="space-y-2">
          <Label htmlFor="bills-status">Status</Label>
          <Select
            id="bills-status"
            value={filters.status ?? ""}
            onChange={(event) =>
              update({
                status: event.target.value ? (event.target.value as SupplierBillStatus) : undefined,
                page: 1,
              })
            }
          >
            <option value="">All statuses</option>
            {BILL_STATUS_FILTER_OPTIONS.map((status) => (
              <option key={status} value={status}>
                {BILL_STATUS_LABELS[status]}
              </option>
            ))}
          </Select>
        </div>
        <label className="flex items-center gap-2 pb-2 text-sm">
          <input
            type="checkbox"
            className="h-4 w-4 rounded border-border accent-accent"
            checked={filters.overdue === true}
            onChange={(event) => update({ overdue: event.target.checked, page: 1 })}
          />
          Overdue only
        </label>
      </div>

      {query.isPending ? <LoadingState label="Loading supplier bills" /> : null}
      {query.isError ? (
        <ErrorState
          message={billReadMessage(query.error, "list")}
          correlationId={isApiError(query.error) ? query.error.correlationId : undefined}
          onRetry={() => void query.refetch()}
        />
      ) : null}
      {result && result.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {filters.status || filters.overdue
            ? "No supplier bills match these filters."
            : "No supplier bills yet."}
        </p>
      ) : null}
      {result && result.items.length > 0 ? (
        <>
          <BillTable bills={result.items} />
          <ListPagination
            page={result.page}
            total={result.total}
            pageSize={BILL_PAGE_SIZE}
            shown={result.items.length}
            onPage={(page) => update({ page })}
          />
        </>
      ) : null}

      {creating ? <NewBillDialog onClose={() => setCreating(false)} /> : null}
    </section>
  );
}
