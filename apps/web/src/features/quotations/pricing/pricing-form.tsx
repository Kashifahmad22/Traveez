import {
  CURRENCY_CODES,
  SUPPLY_MODELS,
  type CurrencyCode,
  type QuotationDetail,
} from "@ghar/contracts";
import { useId, useState } from "react";
import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { ApiError } from "@/lib/api/errors";
import { quotationsApi, type ReplaceDraftPricingInput } from "../api/quotations-api";
import { MutationAlert } from "../detail/mutation-alert";
import { useQuotationWrite } from "../detail/use-quotation-write";
import { LINE_CATEGORY_LABELS, SUPPLY_MODEL_LABELS } from "../labels";
import { pricingErrorTarget, pricingFieldMessage } from "../messages";
import {
  buildPricingRequest,
  pricingFormDefaults,
  type CostingVersion,
  type LineField,
  type PricingFormErrors,
  type PricingFormValues,
} from "./pricing-values";

export interface PricingFormProps {
  quotation: QuotationDetail;
  version: CostingVersion;
  onDone: () => void;
  onCancel: () => void;
}

/** Field-level text from a 400 response, placed on the line and field it names. */
function serverLineErrors(error: unknown): PricingFormErrors {
  const out: PricingFormErrors = { lines: {} };
  if (!(error instanceof ApiError) || error.status !== 400) return out;
  for (const fieldError of error.fieldErrors) {
    const target = pricingErrorTarget(fieldError.path);
    const message = pricingFieldMessage(fieldError.code);
    if (target.line === undefined) {
      out.quote = message;
      continue;
    }
    const field: LineField | "line" = target.field === "quote" ? "line" : target.field;
    out.lines[target.line] = { ...out.lines[target.line], [field]: message };
  }
  return out;
}

/**
 * Prices the DRAFT: one form row per line, plus supply model and overseas package. Amounts are typed in
 * rupees (or the chosen currency's units) and converted to paise strings on submit. The server prices the
 * request and answers with the result; the browser does not compute totals.
 */
export function PricingForm({ quotation, version, onDone, onCancel }: PricingFormProps) {
  const idBase = useId();
  const form = useForm<PricingFormValues>({ defaultValues: pricingFormDefaults(version) });
  const [clientErrors, setClientErrors] = useState<PricingFormErrors>({ lines: {} });
  const save = useQuotationWrite(
    quotation.id,
    (body: ReplaceDraftPricingInput) => quotationsApi.savePricing(quotation.id, body),
    onDone,
  );
  const serverErrors = serverLineErrors(save.error);

  function submit(values: PricingFormValues) {
    const built = buildPricingRequest(values, quotation.version);
    if (!built.ok) {
      setClientErrors(built.errors);
      return;
    }
    setClientErrors({ lines: {} });
    save.mutate(built.body);
  }

  const lineError = (index: number, field: LineField | "line"): string | undefined =>
    clientErrors.lines[index]?.[field] ?? serverErrors.lines[index]?.[field];
  const id = (suffix: string) => `${idBase}-${suffix}`;

  return (
    <form
      aria-label="Price quotation"
      className="space-y-6 rounded-md border border-border bg-surface p-4"
      onSubmit={form.handleSubmit(submit)}
      noValidate
    >
      <p className="text-sm text-muted-foreground">
        Enter each cost in rupees (or the chosen currency), then the markup: a percentage on landed
        cost, or a fixed amount. The server prices the lines and returns the result.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={id("supply-model")}>Supply model</Label>
          <Select id={id("supply-model")} {...form.register("supplyModel")}>
            <option value="">Not set</option>
            {SUPPLY_MODELS.map((model) => (
              <option key={model} value={model}>
                {SUPPLY_MODEL_LABELS[model] ?? model}
              </option>
            ))}
          </Select>
          <FieldError id={id("quote-error")} message={clientErrors.quote ?? serverErrors.quote} />
        </div>
        <div className="flex items-end gap-2">
          <input
            id={id("overseas")}
            type="checkbox"
            className="h-4 w-4"
            {...form.register("isOverseasPackage")}
          />
          <Label htmlFor={id("overseas")}>Overseas package</Label>
        </div>
      </div>

      {version.lines.map((line, index) => {
        const field = (name: string) => id(`${index}-${name}`);
        const errorText = (name: LineField | "line") => lineError(index, name);
        return (
          <fieldset key={line.id} className="space-y-4 rounded-md border border-border p-3">
            <legend className="px-1 text-sm font-medium text-foreground">
              Line {index + 1} · {LINE_CATEGORY_LABELS[line.category] ?? line.category}
            </legend>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor={field("description")}>Description</Label>
                <Input
                  id={field("description")}
                  aria-invalid={errorText("description") ? true : undefined}
                  aria-describedby={
                    errorText("description") ? field("description-error") : undefined
                  }
                  {...form.register(`lines.${index}.description`)}
                />
                <FieldError id={field("description-error")} message={errorText("description")} />
              </div>
              <div className="space-y-2">
                <Label htmlFor={field("quantity")}>Quantity</Label>
                <Input
                  id={field("quantity")}
                  inputMode="numeric"
                  aria-invalid={errorText("quantity") ? true : undefined}
                  aria-describedby={errorText("quantity") ? field("quantity-error") : undefined}
                  {...form.register(`lines.${index}.quantity`)}
                />
                <FieldError id={field("quantity-error")} message={errorText("quantity")} />
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-2">
                <Label htmlFor={field("currency")}>Unit cost currency</Label>
                <Select id={field("currency")} {...form.register(`lines.${index}.currency`)}>
                  {CURRENCY_CODES.map((code: CurrencyCode) => (
                    <option key={code} value={code}>
                      {code}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor={field("amount")}>Unit cost amount</Label>
                <Input
                  id={field("amount")}
                  inputMode="decimal"
                  placeholder="1,500.50"
                  aria-invalid={errorText("unitCost") ? true : undefined}
                  aria-describedby={errorText("unitCost") ? field("amount-error") : undefined}
                  {...form.register(`lines.${index}.amount`)}
                />
                <FieldError id={field("amount-error")} message={errorText("unitCost")} />
              </div>
              <div className="space-y-2">
                <Label htmlFor={field("markup-kind")}>Markup</Label>
                <div className="flex gap-2">
                  <Select
                    id={field("markup-kind")}
                    className="w-28"
                    {...form.register(`lines.${index}.markupKind`)}
                  >
                    <option value="percent">%</option>
                    <option value="amount">₹ fixed</option>
                  </Select>
                  <Input
                    id={field("markup")}
                    inputMode="decimal"
                    aria-label="Markup value"
                    aria-invalid={errorText("markup") ? true : undefined}
                    aria-describedby={errorText("markup") ? field("markup-error") : undefined}
                    {...form.register(`lines.${index}.markupValue`)}
                  />
                </div>
                <FieldError id={field("markup-error")} message={errorText("markup")} />
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor={field("tax-code")}>Supplier tax rule code (optional)</Label>
                <Input
                  id={field("tax-code")}
                  placeholder="Leave empty unless told"
                  aria-invalid={errorText("supplierTaxRuleCode") ? true : undefined}
                  aria-describedby={
                    errorText("supplierTaxRuleCode") ? field("tax-code-error") : undefined
                  }
                  {...form.register(`lines.${index}.supplierTaxRuleCode`)}
                />
                <FieldError
                  id={field("tax-code-error")}
                  message={errorText("supplierTaxRuleCode")}
                />
              </div>
              <div className="flex items-end gap-2">
                <input
                  id={field("includes-tax")}
                  type="checkbox"
                  className="h-4 w-4"
                  {...form.register(`lines.${index}.supplierPriceIncludesTax`)}
                />
                <Label htmlFor={field("includes-tax")}>Supplier price includes tax</Label>
              </div>
            </div>
            <FieldError id={field("line-error")} message={errorText("line")} />
          </fieldset>
        );
      })}
      <MutationAlert error={save.error} quotationId={quotation.id} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Pricing..." : "Save and price"}
        </Button>
      </div>
    </form>
  );
}
