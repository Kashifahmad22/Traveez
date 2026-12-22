import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Link } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ListPagination } from "@/features/catalog/shared/list-pagination";
import { useDebouncedValue } from "@/features/catalog/shared/list-params";
import { itineraryTemplatesApi, type TemplateListParams } from "../api/templates-api";
import { itineraryTemplatePath } from "../paths";
import { templateKeys } from "../query-keys";

export const TEMPLATE_PAGE_SIZE = 25;
const SEARCH_DEBOUNCE_MS = 300;

/**
 * Trips > Itinerary templates (ENG-3, D-089). Templates are shared by the organisation, so every itineraries.view
 * holder sees them. Ordered by name; search matches name, tag or destination. Archived ones are hidden until
 * "Show archived" is ticked.
 */
export function ItineraryTemplateListPage() {
  const ids = { search: useId(), archived: useId() };
  const [searchText, setSearchText] = useState("");
  const q = useDebouncedValue(searchText.trim(), SEARCH_DEBOUNCE_MS);
  const [includeArchived, setIncludeArchived] = useState(false);
  // The page resets to 1 whenever a filter changes: the page is kept with the filters it belongs to.
  const filterKey = JSON.stringify([q, includeArchived]);
  const [pageState, setPageState] = useState({ key: filterKey, page: 1 });
  const page = pageState.key === filterKey ? pageState.page : 1;
  const setPage = (next: number) => setPageState({ key: filterKey, page: next });

  const params: TemplateListParams = {
    page,
    pageSize: TEMPLATE_PAGE_SIZE,
    q: q === "" ? undefined : q,
    includeArchived,
  };
  const list = useQuery({
    queryKey: templateKeys.list(params),
    queryFn: ({ signal }) => itineraryTemplatesApi.list(params, signal),
    placeholderData: keepPreviousData,
  });

  const filtered = q !== "" || includeArchived;

  return (
    <section className="max-w-5xl space-y-6" aria-labelledby="templates-heading">
      <div className="space-y-2">
        <h1 id="templates-heading" className="text-2xl font-semibold text-foreground">
          Itinerary templates
        </h1>
        <p className="text-sm text-muted-foreground">
          Reusable trips without dates or prices. Start a new itinerary option from one, or save an
          option as a template.
        </p>
      </div>

      <form
        role="search"
        aria-label="Filter templates"
        onSubmit={(event) => event.preventDefault()}
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
      >
        <div className="space-y-2 lg:col-span-2">
          <Label htmlFor={ids.search}>Search templates</Label>
          <Input
            id={ids.search}
            type="search"
            placeholder="Name, tag or destination"
            autoComplete="off"
            maxLength={100}
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
          />
        </div>
        <div className="flex items-end">
          <label htmlFor={ids.archived} className="flex items-center gap-2 text-sm text-foreground">
            <input
              id={ids.archived}
              type="checkbox"
              checked={includeArchived}
              onChange={(event) => setIncludeArchived(event.target.checked)}
            />
            Show archived
          </label>
        </div>
      </form>

      {list.isPending ? <LoadingState label="Loading templates" /> : null}
      {list.isError ? (
        <ApiErrorView error={list.error} onRetry={() => void list.refetch()} />
      ) : null}
      {list.isSuccess ? (
        list.data.items.length === 0 ? (
          <p className="rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
            {filtered
              ? "No templates match your search."
              : "No templates yet. Save an itinerary option as a template to start the library."}
          </p>
        ) : (
          <div className="space-y-4">
            <div className="overflow-x-auto rounded-md border border-border">
              <table className="w-full text-left text-sm">
                <caption className="sr-only">Itinerary templates, by name</caption>
                <thead className="bg-muted text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">
                      Name
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      Destinations
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      Nights
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      Days
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      Status
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.items.map((template) => (
                    <tr key={template.id} className="border-t border-border">
                      <td className="px-3 py-2">
                        <Link
                          to={itineraryTemplatePath(template.id)}
                          className="font-medium text-accent hover:underline"
                        >
                          {template.name}
                        </Link>
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">
                        {template.destinations.join(", ") || "None"}
                      </td>
                      <td className="px-3 py-2">{template.nights}</td>
                      <td className="px-3 py-2">{template.dayCount}</td>
                      <td className="px-3 py-2">
                        {template.archived ? <Badge tone="neutral">Archived</Badge> : "Active"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ListPagination
              page={list.data.page}
              total={list.data.total}
              pageSize={list.data.pageSize}
              shown={list.data.items.length}
              onPage={setPage}
            />
          </div>
        )
      ) : null}
    </section>
  );
}
