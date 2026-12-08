import { useInfiniteQuery, type QueryKey } from "@tanstack/react-query";
import type { OwnerCandidate } from "@ghar/contracts";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useDebouncedValue } from "../hooks/use-customer-lookup";
import type { PageOf } from "../api/customers-api";

export const CANDIDATE_SEARCH_DEBOUNCE_MS = 300;

export interface OwnerCandidatePickerProps {
  label: string;
  value: OwnerCandidate | undefined;
  onChange: (next: OwnerCandidate | undefined) => void;
  /** Loads one page of eligible employees for a search text. The server decides eligibility (D-067). */
  load: (q: string, page: number, signal: AbortSignal) => Promise<PageOf<OwnerCandidate>>;
  queryKeyFor: (q: string) => QueryKey;
  error?: string | undefined;
  /** What is being handed over, for the hint under the search box. Defaults to "a customer". */
  recordLabel?: string;
}

/**
 * Picks a new owner from the server's eligible list (D-067). No employee directory is read: the list
 * already holds only people the caller may hand the record to, with their department to tell names apart.
 */
export function OwnerCandidatePicker({
  label,
  value,
  onChange,
  load,
  queryKeyFor,
  error,
  recordLabel = "a customer",
}: OwnerCandidatePickerProps) {
  const inputId = useId();
  const hintId = `${inputId}-hint`;
  const errorId = `${inputId}-error`;
  const [text, setText] = useState("");
  const search = useDebouncedValue(text.trim(), CANDIDATE_SEARCH_DEBOUNCE_MS);
  const candidates = useInfiniteQuery({
    queryKey: queryKeyFor(search),
    queryFn: ({ pageParam, signal }) => load(search, pageParam, signal),
    initialPageParam: 1,
    getNextPageParam: (last) =>
      last.page * last.pageSize < last.total ? last.page + 1 : undefined,
    enabled: value === undefined,
  });
  const items = candidates.data?.pages.flatMap((page) => page.items) ?? [];
  const total = candidates.data?.pages[0]?.total ?? 0;

  if (value) {
    return (
      <div className="space-y-2">
        <Label>{label}</Label>
        <div className="flex items-center justify-between gap-3 rounded-md border border-border bg-surface p-3">
          <p className="text-sm">
            <span className="font-medium text-foreground">{value.name}</span>{" "}
            <span className="text-muted-foreground">{value.departmentName ?? "No department"}</span>
          </p>
          <Button variant="ghost" size="sm" onClick={() => onChange(undefined)}>
            Change
          </Button>
        </div>
        <FieldError id={errorId} message={error} />
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <Label htmlFor={inputId}>{label}</Label>
      <Input
        id={inputId}
        type="search"
        autoComplete="off"
        maxLength={100}
        value={text}
        placeholder="Type a name"
        aria-describedby={error ? `${hintId} ${errorId}` : hintId}
        aria-invalid={error ? true : undefined}
        onChange={(event) => setText(event.target.value)}
      />
      <p id={hintId} className="text-xs text-muted-foreground">
        Only employees you can hand {recordLabel} to are listed.
      </p>
      {candidates.isPending ? (
        <p role="status" className="text-sm text-muted-foreground">
          Loading employees...
        </p>
      ) : candidates.isError && items.length === 0 ? (
        <p role="alert" className="flex flex-wrap items-center gap-2 text-sm text-danger">
          Could not load employees.
          <Button variant="outline" size="sm" onClick={() => void candidates.refetch()}>
            Retry
          </Button>
        </p>
      ) : items.length === 0 ? (
        <p role="status" className="text-sm text-muted-foreground">
          No eligible employees.
        </p>
      ) : (
        <>
          <ul
            aria-label="Eligible employees"
            className="divide-y divide-border rounded-md border border-border"
          >
            {items.map((candidate) => (
              <li key={candidate.employeeId}>
                <button
                  type="button"
                  onClick={() => onChange(candidate)}
                  className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <span className="font-medium text-foreground">{candidate.name}</span>
                  <span className="text-muted-foreground">
                    {candidate.departmentName ?? "No department"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <p role="status" className="text-xs text-muted-foreground">
            {`Showing ${items.length} of ${total}.`}
          </p>
          {candidates.isError ? (
            <p role="alert" className="text-sm text-danger">
              Could not load more employees.
            </p>
          ) : null}
          {candidates.hasNextPage ? (
            <Button
              variant="outline"
              size="sm"
              disabled={candidates.isFetchingNextPage}
              onClick={() => void candidates.fetchNextPage()}
            >
              {candidates.isFetchingNextPage ? "Loading more..." : "Show more"}
            </Button>
          ) : null}
        </>
      )}
      <FieldError id={errorId} message={error} />
    </div>
  );
}
