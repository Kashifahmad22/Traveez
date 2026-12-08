import { useQuery } from "@tanstack/react-query";
import { customerListQuerySchema } from "@ghar/contracts";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { customersApi } from "@/features/customers/api/customers-api";
import { useDebouncedValue } from "@/features/customers/hooks/use-customer-lookup";
import { customerKeys } from "@/features/customers/query-keys";

export interface CustomerRef {
  id: string;
  displayName: string;
}

const SEARCH_DEBOUNCE_MS = 300;
const MIN_SEARCH_LENGTH = 2;

/**
 * Picks the enquiry's customer from `GET /customers?q=` (the caller's customers.view scope). Archived
 * customers are not offered; the server would refuse them with customer_archived anyway.
 */
export function CustomerPicker({
  value,
  onChange,
  error,
}: {
  value: CustomerRef | undefined;
  onChange: (next: CustomerRef | undefined) => void;
  error?: string | undefined;
}) {
  const inputId = useId();
  const [text, setText] = useState("");
  const search = useDebouncedValue(text.trim(), SEARCH_DEBOUNCE_MS);
  const searching = search.length >= MIN_SEARCH_LENGTH;
  const query = customerListQuerySchema.parse({
    page: 1,
    pageSize: 10,
    sort: "displayName",
    ...(searching ? { q: search } : {}),
  });

  const results = useQuery({
    queryKey: customerKeys.list(query),
    queryFn: ({ signal }) => customersApi.list(query, signal),
    enabled: searching && value === undefined,
  });

  if (value) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/40 p-3">
        <p className="text-sm">
          <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Customer
          </span>
          <span className="block font-medium text-foreground">{value.displayName}</span>
        </p>
        <Button type="button" variant="outline" size="sm" onClick={() => onChange(undefined)}>
          Change customer
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <Label htmlFor={inputId}>Search for the customer</Label>
      <Input
        id={inputId}
        type="search"
        autoComplete="off"
        placeholder="Type at least two letters of the name or a phone number"
        maxLength={100}
        value={text}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${inputId}-error` : undefined}
        onChange={(event) => setText(event.target.value)}
      />
      {searching && results.isPending ? (
        <p role="status" className="text-sm text-muted-foreground">
          Searching customers...
        </p>
      ) : null}
      {searching && results.isError ? (
        <p role="alert" className="text-sm text-danger">
          Customers could not be searched. Try again.
        </p>
      ) : null}
      {searching && results.data ? (
        results.data.items.length > 0 ? (
          <ul
            aria-label="Matching customers"
            className="divide-y divide-border rounded-md border border-border bg-surface"
          >
            {results.data.items.map((customer) => (
              <li key={customer.id}>
                <button
                  type="button"
                  className="w-full px-3 py-2 text-left text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                  onClick={() => onChange({ id: customer.id, displayName: customer.displayName })}
                >
                  {customer.displayName}
                  <span className="ml-2 text-xs text-muted-foreground">{customer.owner.name}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No customer matches that search.</p>
        )
      ) : null}
      <FieldError id={`${inputId}-error`} message={error} />
    </div>
  );
}
