import type { QuotationDetail, QuotationVersion } from "@ghar/contracts";
import { useId, useState } from "react";
import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { quotationsApi, type UpdateDraftContentInput } from "../api/quotations-api";
import { MutationAlert } from "../detail/mutation-alert";
import { useQuotationWrite } from "../detail/use-quotation-write";
import {
  buildContentRequest,
  contentFormDefaults,
  type ContentFieldErrors,
  type ContentFormValues,
} from "./content-values";

export interface ContentFormProps {
  quotation: QuotationDetail;
  version: QuotationVersion;
  onDone: () => void;
  onCancel: () => void;
}

const TEXT_FIELDS = ["termsText", "paymentTermsText", "notesToCustomer"] as const;

/**
 * Edits the customer-facing text of the DRAFT (PATCH with expectedVersion). Values are kept on a 409 so the
 * user can reload the latest version and re-apply them. expectedVersion is read at submit time.
 */
export function ContentForm({ quotation, version, onDone, onCancel }: ContentFormProps) {
  const idBase = useId();
  const form = useForm<ContentFormValues>({ defaultValues: contentFormDefaults(version) });
  const [errors, setErrors] = useState<ContentFieldErrors>({});
  const save = useQuotationWrite(
    quotation.id,
    (body: UpdateDraftContentInput) => quotationsApi.saveContent(quotation.id, body),
    onDone,
  );

  function submit(values: ContentFormValues) {
    const built = buildContentRequest(values, quotation.version);
    if (!built.ok) {
      setErrors(built.errors);
      return;
    }
    setErrors({});
    save.mutate(built.body);
  }

  const id = (name: keyof ContentFormValues) => `${idBase}-${name}`;
  const described = (name: keyof ContentFormValues) =>
    errors[name] ? `${id(name)}-error` : undefined;

  return (
    <form
      aria-label="Edit quotation content"
      className="space-y-4 rounded-md border border-border bg-surface p-4"
      onSubmit={form.handleSubmit(submit)}
      noValidate
    >
      <div className="space-y-2">
        <Label htmlFor={id("validUntil")}>Valid until</Label>
        <Input
          id={id("validUntil")}
          type="date"
          aria-invalid={errors.validUntil ? true : undefined}
          aria-describedby={described("validUntil")}
          {...form.register("validUntil")}
        />
        <FieldError id={described("validUntil") ?? ""} message={errors.validUntil} />
        <p className="text-xs text-muted-foreground">Leave empty for no validity date.</p>
      </div>
      <div className="space-y-2">
        <Label htmlFor={id("inclusions")}>Inclusions (one per line)</Label>
        <Textarea
          id={id("inclusions")}
          rows={4}
          aria-invalid={errors.inclusions ? true : undefined}
          aria-describedby={described("inclusions")}
          {...form.register("inclusions")}
        />
        <FieldError id={described("inclusions") ?? ""} message={errors.inclusions} />
      </div>
      <div className="space-y-2">
        <Label htmlFor={id("exclusions")}>Exclusions (one per line)</Label>
        <Textarea
          id={id("exclusions")}
          rows={4}
          aria-invalid={errors.exclusions ? true : undefined}
          aria-describedby={described("exclusions")}
          {...form.register("exclusions")}
        />
        <FieldError id={described("exclusions") ?? ""} message={errors.exclusions} />
      </div>
      {TEXT_FIELDS.map((name) => (
        <div key={name} className="space-y-2">
          <Label htmlFor={id(name)}>
            {name === "termsText"
              ? "Terms"
              : name === "paymentTermsText"
                ? "Payment terms"
                : "Notes to customer"}
          </Label>
          <Textarea
            id={id(name)}
            rows={3}
            aria-invalid={errors[name] ? true : undefined}
            aria-describedby={described(name)}
            {...form.register(name)}
          />
          <FieldError id={described(name) ?? ""} message={errors[name]} />
        </div>
      ))}
      <MutationAlert error={save.error} quotationId={quotation.id} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving..." : "Save content"}
        </Button>
      </div>
    </form>
  );
}
