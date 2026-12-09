import type { UseQueryResult } from "@tanstack/react-query";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ListPagination } from "../shared/list-pagination";
import type { SelectionKind } from "./selection-state";

/** The fields every selection card shows. Each list maps its projection onto this shape. */
export interface SelectionCard {
  id: string;
  name: string;
  place: string;
  meta: string;
}

export interface SelectionPage<R> {
  items: R[];
  page: number;
  pageSize: number;
  total: number;
}

export interface SelectionResultsProps<R> {
  kind: SelectionKind;
  list: UseQueryResult<SelectionPage<R>>;
  /** Maps a projection row onto the card. Only projection fields are used. */
  toCard: (row: R) => SelectionCard;
  pageSize: number;
  filtersActive: boolean;
  emptyCopy: string;
  selectedIds: ReadonlySet<string>;
  onPage: (page: number) => void;
  onDetails: (id: string) => void;
  onSelect: (card: SelectionCard) => void;
  onRemove: (kind: SelectionKind, id: string) => void;
}

/** Loading, error, empty and the result cards with pagination for one selection list. */
export function SelectionResults<R>({
  kind,
  list,
  toCard,
  pageSize,
  filtersActive,
  emptyCopy,
  selectedIds,
  onPage,
  onDetails,
  onSelect,
  onRemove,
}: SelectionResultsProps<R>) {
  if (list.isError) return <ApiErrorView error={list.error} onRetry={() => void list.refetch()} />;
  if (list.isPending || !list.data) {
    return <LoadingState label={kind === "hotel" ? "Loading hotels" : "Loading vehicles"} />;
  }
  const { items, page, total } = list.data;
  return (
    <div className="space-y-4" aria-busy={list.isPlaceholderData ? true : undefined}>
      {items.length === 0 ? (
        <p
          role="status"
          className="rounded-md border border-border bg-surface p-6 text-center text-sm text-muted-foreground"
        >
          {filtersActive ? "No matches for these filters." : emptyCopy}
        </p>
      ) : (
        <ul
          className="grid gap-3 sm:grid-cols-2"
          aria-label={kind === "hotel" ? "Hotels" : "Vehicles"}
        >
          {items.map((row) => {
            const card = toCard(row);
            const selected = selectedIds.has(card.id);
            return (
              <li
                key={card.id}
                className="flex flex-col gap-3 rounded-md border border-border bg-surface p-4"
              >
                <div className="space-y-1">
                  <p className="font-medium text-foreground">{card.name}</p>
                  <p className="text-sm text-muted-foreground">{card.place}</p>
                  <p className="text-xs text-muted-foreground">{card.meta}</p>
                </div>
                <div className="mt-auto flex flex-wrap items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label={`Details for ${card.name}`}
                    onClick={() => onDetails(card.id)}
                  >
                    Details
                  </Button>
                  {selected ? (
                    <>
                      <Badge tone="info">Selected</Badge>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Remove ${card.name}`}
                        onClick={() => onRemove(kind, card.id)}
                      >
                        Remove
                      </Button>
                    </>
                  ) : (
                    <Button
                      size="sm"
                      aria-label={`Select ${card.name}`}
                      onClick={() => onSelect(card)}
                    >
                      Select
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <ListPagination
        page={page}
        total={total}
        pageSize={pageSize}
        shown={items.length}
        onPage={onPage}
      />
    </div>
  );
}
