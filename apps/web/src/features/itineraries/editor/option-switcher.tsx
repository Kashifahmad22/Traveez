import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { itinerariesApi } from "../api/itineraries-api";
import { optionHeading } from "../labels";
import { itineraryEditorPath } from "../paths";
import { itineraryKeys } from "../query-keys";

/** Links to the other options of the same enquiry, archived ones included, so each can be opened. */
export function OptionSwitcher({ enquiryId, currentId }: { enquiryId: string; currentId: string }) {
  const options = useQuery({
    queryKey: itineraryKeys.list(enquiryId, true),
    queryFn: ({ signal }) => itinerariesApi.listForEnquiry(enquiryId, true, signal),
  });
  if (options.isPending) return <p className="text-sm text-muted-foreground">Loading options...</p>;
  if (options.isError) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <span>The other options could not be loaded.</span>
        <Button type="button" variant="ghost" size="sm" onClick={() => void options.refetch()}>
          Retry
        </Button>
      </div>
    );
  }
  if (options.data.items.length < 2) return null;
  return (
    <nav aria-label="Options for this enquiry">
      <ul className="flex flex-wrap gap-2">
        {options.data.items.map((option) => {
          const current = option.id === currentId;
          return (
            <li key={option.id}>
              <Link
                to={itineraryEditorPath(option.id)}
                aria-current={current ? "page" : undefined}
                className={`inline-flex rounded-md border px-3 py-1.5 text-sm ${
                  current
                    ? "border-accent bg-accent/10 font-medium text-foreground"
                    : "border-border text-accent hover:bg-muted"
                }`}
              >
                {optionHeading(option)}
                {option.archived ? " (archived)" : ""}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
