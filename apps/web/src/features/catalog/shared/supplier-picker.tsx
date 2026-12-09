import { useQuery } from "@tanstack/react-query";
import type { SupplierFamily, SupplierListQuery } from "@ghar/contracts";
import { PAGE_SIZE_MAX } from "@ghar/contracts";
import { Select } from "@/components/ui/select";
import { suppliersApi } from "@/features/suppliers/api/suppliers-api";
import { catalogKeys } from "../query-keys";
import { Field } from "./form-field";

/**
 * Suppliers of one family for a picker (the first page, sorted by name). The API scopes the rows, and an
 * archived supplier is left out unless `includeArchived` is set.
 */
export function useSupplierOptions(family: SupplierFamily, includeArchived = false) {
  return useQuery({
    queryKey: catalogKeys.supplierOptions(family, includeArchived),
    queryFn: ({ signal }) => {
      const query: SupplierListQuery = {
        page: 1,
        pageSize: PAGE_SIZE_MAX,
        includeArchived,
        sort: "name",
      };
      return suppliersApi[family].list(query, signal);
    },
  });
}

export interface SupplierPickerProps {
  id: string;
  label: string;
  family: SupplierFamily;
  value: string;
  onChange: (supplierId: string) => void;
  onBlur?: () => void;
  error: string | undefined;
  required?: boolean;
  includeArchived?: boolean;
  /**
   * The record's current supplier. Shown even when it is archived or outside the list, so an edit
   * never silently drops the link.
   */
  current?: { id: string; name: string; archived: boolean } | undefined;
  /** Hint under the field, e.g. what a hotel or vehicle links to. */
  hint?: string;
}

/** A native select of suppliers. Loading, empty and error states render in place of the options. */
export function SupplierPicker({
  id,
  label,
  family,
  value,
  onChange,
  onBlur,
  error,
  required = false,
  includeArchived = false,
  current,
  hint,
}: SupplierPickerProps) {
  const options = useSupplierOptions(family, includeArchived);
  const items = options.data?.items ?? [];
  const extra = current && !items.some((supplier) => supplier.id === current.id) ? [current] : [];
  const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-error` : null]
    .filter(Boolean)
    .join(" ");

  return (
    <Field id={id} label={label} error={error} hint={hint} required={required}>
      <Select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onBlur}
        required={required}
        disabled={options.isPending && !current}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy || undefined}
      >
        <option value="">
          {options.isPending && !current ? "Loading suppliers…" : "Choose a supplier"}
        </option>
        {extra.map((supplier) => (
          <option key={supplier.id} value={supplier.id}>
            {supplier.name}
            {supplier.archived ? " (archived)" : ""}
          </option>
        ))}
        {items.map((supplier) => (
          <option key={supplier.id} value={supplier.id}>
            {supplier.name}
          </option>
        ))}
      </Select>
      {options.isError ? (
        <p role="alert" className="text-xs text-danger">
          Suppliers could not be loaded.{" "}
          <button type="button" className="underline" onClick={() => void options.refetch()}>
            Try again
          </button>
        </p>
      ) : null}
      {options.isSuccess && items.length === 0 && extra.length === 0 ? (
        <p role="status" className="text-xs text-muted-foreground">
          No active suppliers of this type yet. Add one under the supplier list first.
        </p>
      ) : null}
      {options.data && options.data.total > items.length ? (
        <p className="text-xs text-muted-foreground">
          Showing the first {items.length} of {options.data.total} suppliers. Search in the supplier
          list for the rest.
        </p>
      ) : null}
    </Field>
  );
}
