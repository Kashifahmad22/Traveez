import { useQueryClient } from "@tanstack/react-query";
import type { SupplierDetail, SupplierFamily } from "@ghar/contracts";
import { useId, useState, type ReactNode } from "react";
import { Controller, useForm, useWatch, type UseFormRegisterReturn } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/api/errors";
import { suppliersApi } from "../api/suppliers-api";
import { FAMILY_CONFIG, fixedCategoryOf } from "../family";
import { CATEGORY_LABELS, GST_STATUS_OPTIONS } from "../labels";
import {
  GST_VERIFICATION_RESET_NOTE,
  supplierCodeMessage,
  supplierMutationMessage,
} from "../messages";
import { supplierKeys } from "../query-keys";
import {
  emptySupplierFormValues,
  planCreate,
  planUpdate,
  stateFromGstin,
  supplierFormValues,
  toFormPath,
  type FormIssue,
  type SupplierFormField,
  type SupplierFormValues,
} from "./supplier-form-values";

type Errors = Partial<Record<SupplierFormField, string>>;

export interface SupplierFormProps {
  family: SupplierFamily;
  /** Present in edit mode: the server's current view (its version guards the save). */
  supplier?: SupplierDetail;
  onSaved: (supplier: SupplierDetail) => void;
  onCancel: () => void;
}

/** `aria-invalid` and `aria-describedby` for a control, so its error and hint are read out. */
function controlProps(id: string, error: string | undefined, hasHint: boolean) {
  const describedBy = [hasHint ? `${id}-hint` : null, error ? `${id}-error` : null]
    .filter(Boolean)
    .join(" ");
  return {
    "aria-invalid": error ? (true as const) : undefined,
    "aria-describedby": describedBy || undefined,
  };
}

function Field({
  id,
  label,
  error,
  hint,
  required = false,
  children,
}: {
  id: string;
  label: string;
  error: string | undefined;
  hint?: string | undefined;
  required?: boolean | undefined;
  children: ReactNode;
}) {
  return (
    <div className="space-y-2" data-required={required ? "true" : undefined}>
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint ? (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
      <FieldError id={`${id}-error`} message={error} />
    </div>
  );
}

/** A labelled text input wired to react-hook-form. */
function TextField({
  id,
  label,
  error,
  hint,
  register,
  required,
  type,
  inputMode,
  maxLength,
}: {
  id: string;
  label: string;
  error: string | undefined;
  hint?: string;
  register: UseFormRegisterReturn;
  required?: boolean;
  type?: string;
  inputMode?: "text" | "tel" | "numeric" | "email";
  maxLength?: number;
}) {
  return (
    <Field id={id} label={label} error={error} hint={hint} required={required}>
      <Input
        id={id}
        type={type ?? "text"}
        inputMode={inputMode}
        maxLength={maxLength}
        required={required}
        autoComplete="off"
        {...controlProps(id, error, hint !== undefined)}
        {...register}
      />
    </Field>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="space-y-4 rounded-md border border-border bg-surface p-4"
    >
      <h2 id={headingId} className="text-base font-semibold text-foreground">
        {title}
      </h2>
      {note ? <p className="text-sm text-muted-foreground">{note}</p> : null}
      <div className="grid gap-4 sm:grid-cols-2">{children}</div>
    </section>
  );
}

/** True when the form's GST registration differs from the stored one (the server resets verification). */
export function gstDiffers(
  supplier: SupplierDetail,
  values: Pick<SupplierFormValues, "gstStatus" | "gstin" | "gstStateCode">,
): boolean {
  if (values.gstStatus !== supplier.gstStatus) return true;
  if (values.gstStatus !== "REGISTERED") return false;
  return (
    values.gstin.trim().toUpperCase() !== (supplier.gstin ?? "") ||
    values.gstStateCode.trim() !== (supplier.gstStateCode ?? "")
  );
}

/**
 * Create and edit a supplier of one family (SUP-1). Validation runs through planCreate / planUpdate, which
 * apply the contract's rules; the server's field errors land on the same fields. The category choices
 * and the GST fields follow the family and the GST status.
 */
export function SupplierForm({ family, supplier, onSaved, onCancel }: SupplierFormProps) {
  const queryClient = useQueryClient();
  const config = FAMILY_CONFIG[family];
  const fixedCategory = fixedCategoryOf(family);
  const form = useForm<SupplierFormValues>({
    defaultValues: supplier ? supplierFormValues(supplier) : emptySupplierFormValues(family),
  });
  const { control, register, handleSubmit, formState, setValue, getValues } = form;
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | undefined>();
  const gstStatus = useWatch({ control, name: "gstStatus" });
  const gstin = useWatch({ control, name: "gstin" });
  const gstStateCode = useWatch({ control, name: "gstStateCode" });
  const registered = gstStatus === "REGISTERED";
  const gstChanged =
    supplier !== undefined && gstDiffers(supplier, { gstStatus, gstin, gstStateCode });
  const editing = supplier !== undefined;

  function applyIssues(issues: readonly FormIssue[]) {
    const map: Errors = {};
    for (const issue of issues) {
      if (issue.path !== "form") map[issue.path] ??= issue.message;
    }
    setErrors(map);
    const formLevel = issues.find((issue) => issue.path === "form");
    setFormError(
      formLevel?.message ?? (issues.length > 0 ? "Check the highlighted fields." : undefined),
    );
  }

  function handleSaveError(error: unknown) {
    if (error instanceof ApiError && error.status === 400 && error.fieldErrors.length > 0) {
      const map: Errors = {};
      let formLevel: string | undefined;
      for (const issue of error.fieldErrors) {
        const path = toFormPath(issue.path);
        const message = supplierCodeMessage(issue.code) ?? issue.message;
        // A fixed category is not rendered, so a category error belongs to the form as a whole.
        if (path === "form" || (path === "category" && fixedCategory)) formLevel ??= message;
        else map[path] ??= message;
      }
      setErrors(map);
      setFormError(
        formLevel ?? (Object.keys(map).length > 0 ? "Check the highlighted fields." : undefined),
      );
      return;
    }
    if (supplier && error instanceof ApiError && (error.status === 409 || error.status === 422)) {
      // A stale or archived record: reload the detail so the page matches the server.
      void queryClient.invalidateQueries({ queryKey: supplierKeys.detail(family, supplier.id) });
    }
    setFormError(supplierMutationMessage(error));
  }

  const onSubmit = handleSubmit(async (values) => {
    setFormError(undefined);
    setErrors({});
    const plan = supplier ? planUpdate(values, supplier) : planCreate(values, family);
    if (!plan.ok) {
      applyIssues(plan.issues);
      return;
    }
    if (plan.kind === "unchanged") {
      if (supplier) onSaved(supplier);
      return;
    }
    try {
      const api = suppliersApi[family];
      const saved =
        plan.kind === "create"
          ? await api.create(plan.body)
          : await api.update(supplier?.id ?? "", plan.body);
      queryClient.setQueryData(supplierKeys.detail(family, saved.id), saved);
      void queryClient.invalidateQueries({ queryKey: supplierKeys.lists(family) });
      onSaved(saved);
    } catch (error) {
      handleSaveError(error);
    }
  });

  const submitLabel = formState.isSubmitting
    ? "Saving..."
    : editing
      ? "Save changes"
      : "Create supplier";

  return (
    <form
      onSubmit={(event) => void onSubmit(event)}
      noValidate
      aria-label={editing ? "Edit supplier" : "New supplier"}
      className="space-y-6"
    >
      <Section title="Basics">
        {fixedCategory ? (
          <div className="space-y-2">
            <span className="text-sm font-medium text-foreground">Category</span>
            <p className="text-sm text-muted-foreground">{CATEGORY_LABELS[fixedCategory]}</p>
          </div>
        ) : (
          <Field id="supplier-category" label="Category" error={errors.category} required>
            <Select
              id="supplier-category"
              disabled={editing}
              {...controlProps("supplier-category", errors.category, false)}
              {...register("category")}
            >
              <option value="">Choose a category</option>
              {config.categories.map((category) => (
                <option key={category} value={category}>
                  {CATEGORY_LABELS[category]}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <TextField
          id="supplier-name"
          label="Supplier name"
          error={errors.name}
          required
          register={register("name")}
          maxLength={200}
        />
        <TextField
          id="supplier-legal-name"
          label="Legal name"
          error={errors.legalName}
          register={register("legalName")}
          maxLength={200}
        />
      </Section>

      <Section title="Contact">
        <TextField
          id="supplier-contact-name"
          label="Contact person"
          error={errors.contactName}
          register={register("contactName")}
          maxLength={200}
        />
        <TextField
          id="supplier-phone"
          label="Phone"
          error={errors.phone}
          hint="Indian mobile or international format, e.g. +91 98765 43210."
          register={register("phone")}
          inputMode="tel"
        />
        <TextField
          id="supplier-whatsapp"
          label="WhatsApp"
          error={errors.whatsapp}
          register={register("whatsapp")}
          inputMode="tel"
        />
        <TextField
          id="supplier-email"
          label="Email"
          error={errors.email}
          register={register("email")}
          type="email"
        />
      </Section>

      <Section
        title="Location"
        note="Location is not used for GST. The registered state for GST is entered in the GST section."
      >
        <TextField
          id="supplier-city"
          label="City"
          error={errors.city}
          register={register("city")}
          maxLength={100}
        />
        <TextField
          id="supplier-state"
          label="State code (location)"
          error={errors.stateCode}
          hint="Two digits, e.g. 07 for Delhi."
          register={register("stateCode")}
          inputMode="numeric"
          maxLength={2}
        />
        <TextField
          id="supplier-country"
          label="Country"
          error={errors.country}
          hint="Two letters, e.g. IN."
          register={register("country")}
          maxLength={2}
        />
      </Section>

      <Section title="GST registration">
        <Field id="supplier-gst-status" label="GST status" error={errors.gstStatus}>
          <Select
            id="supplier-gst-status"
            {...controlProps("supplier-gst-status", errors.gstStatus, false)}
            {...register("gstStatus")}
          >
            {GST_STATUS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </Field>
        {registered ? (
          <>
            <Field
              id="supplier-gstin"
              label="GSTIN"
              error={errors.gstin}
              required
              hint="The first two digits are the registered state."
            >
              <Controller
                control={control}
                name="gstin"
                render={({ field }) => (
                  <Input
                    id="supplier-gstin"
                    value={field.value}
                    maxLength={15}
                    required
                    autoCapitalize="characters"
                    autoComplete="off"
                    onBlur={field.onBlur}
                    ref={field.ref}
                    {...controlProps("supplier-gstin", errors.gstin, true)}
                    onChange={(event) => {
                      const previous = getValues("gstin");
                      const next = event.target.value.toUpperCase().replace(/\s/g, "");
                      field.onChange(next);
                      // Pre-fill the registered state from the GSTIN, unless the user chose another.
                      const prefix = stateFromGstin(next);
                      const current = getValues("gstStateCode");
                      if (
                        prefix !== undefined &&
                        (current === "" || current === stateFromGstin(previous))
                      ) {
                        setValue("gstStateCode", prefix, { shouldDirty: true });
                      }
                    }}
                  />
                )}
              />
            </Field>
            <TextField
              id="supplier-gst-state"
              label="Registered state code"
              error={errors.gstStateCode}
              required
              hint="Must match the GSTIN. This is not the location."
              register={register("gstStateCode")}
              inputMode="numeric"
              maxLength={2}
            />
          </>
        ) : null}
        {gstChanged ? (
          <p
            role="note"
            className="rounded-md bg-amber-50 p-3 text-sm text-amber-900 sm:col-span-2"
          >
            {GST_VERIFICATION_RESET_NOTE}
          </p>
        ) : null}
      </Section>

      <Section title="Notes">
        <div className="sm:col-span-2">
          <Field id="supplier-notes" label="Notes" error={errors.notes} hint="For the team only.">
            <Textarea
              id="supplier-notes"
              rows={3}
              maxLength={2000}
              {...controlProps("supplier-notes", errors.notes, true)}
              {...register("notes")}
            />
          </Field>
        </div>
      </Section>

      {formError ? (
        <p role="alert" className="text-sm text-danger">
          {formError}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={formState.isSubmitting}>
          {submitLabel}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
