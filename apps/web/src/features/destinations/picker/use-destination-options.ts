import { useQuery } from "@tanstack/react-query";
import { hasPermission, permissionKey, type DestinationOption } from "@ghar/contracts";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { useDebouncedValue } from "@/features/catalog/shared/list-params";
import { destinationsApi } from "../api/destinations-api";
import { destinationKeys } from "../query-keys";

export const OPTIONS_DEBOUNCE_MS = 250;
export const OPTIONS_LIMIT = 10;

/**
 * Suggestions for the picker: GET /destinations/options, debounced, from one character. Without enquiries.view
 * (cosmetic; the API decides) no request is made and there are simply no suggestions. Free text still works.
 */
export function useDestinationOptions(text: string): DestinationOption[] {
  const user = useAuthenticatedUser();
  const canSuggest = hasPermission(user, permissionKey("enquiries", "view"));
  const q = useDebouncedValue(text.trim(), OPTIONS_DEBOUNCE_MS);
  const query = useQuery({
    queryKey: destinationKeys.options(q, OPTIONS_LIMIT),
    queryFn: ({ signal }) => destinationsApi.options({ q, limit: OPTIONS_LIMIT }, signal),
    enabled: canSuggest && q !== "",
  });
  return query.data ?? [];
}
