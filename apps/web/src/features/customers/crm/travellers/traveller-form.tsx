import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  createTravellerRequestSchema,
  TRAVELLER_GENDERS,
  TRAVELLER_RELATIONS,
  updateTravellerRequestSchema,
  zodIssuesToFieldErrors,
  type CreateTravellerRequest,
  type Traveller,
  type UpdateTravellerRequest,
} from "@ghar/contracts";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { crmApi } from "../../api/crm-api";
import { applyFieldIssues, CrmField, fieldProps } from "../crm-field";
import { GENDER_LABELS, RELATION_LABELS } from "../crm-labels";
import { ApiError } from "@/lib/api/errors";
import {
  crmSaveMessage,
  isTravellerLimit,
  isVersionConflict,
  RECORD_CONFLICT_MESSAGE,
} from "../crm-messages";
import { crmKeys } from "../crm-query-keys";

const FIELDS = ["name", "relation", "dob", "gender", "nationality"] as const;

interface TravellerFormValues {
  name: string;
  relation: string;
  dob: string;
  gender: string;
  nationality: string;
}

type Save =
  | { kind: "create"; body: CreateTravellerRequest }
  | { kind: "edit"; travellerId: string; body: UpdateTravellerRequest };

type Issue = { path: string; message: string };

function valuesFrom(traveller: Traveller | undefined): TravellerFormValues {
  return {
    name: traveller?.name ?? "",
    relation: traveller?.relation ?? "",
    dob: traveller?.dob ?? "",
    gender: traveller?.gender ?? "",
    nationality: traveller?.nationality ?? "",
  };
}

/** Create body: empty optional fields are left out. Format rules are checked by the contract schema. */
function createRaw(values: TravellerFormValues): Record<string, string> {
  const raw: Record<string, string> = { name: values.name.trim(), relation: values.relation };
  if (values.dob) raw.dob = values.dob;
  if (values.gender) raw.gender = values.gender;
  if (values.nationality.trim()) raw.nationality = values.nationality.trim().toUpperCase();
  return raw;
}

/** Edit body: an emptied optional field sends null, which clears it on the server. */
function editRaw(values: TravellerFormValues, traveller: Traveller) {
  const nationality = values.nationality.trim().toUpperCase();
  return {
    expectedVersion: traveller.version,
    name: values.name.trim(),
    relation: values.relation,
    dob: values.dob || null,
    gender: values.gender || null,
    nationality: nationality || null,
  };
}

/** Required fields are checked here for clear copy; everything else comes from the contract schemas. */
function prepare(
  values: TravellerFormValues,
  traveller: Traveller | undefined,
): { save: Save } | { issues: Issue[] } {
  const issues: Issue[] = [];
  if (!values.name.trim()) issues.push({ path: "name", message: "Enter the traveller's name." });
  if (!values.relation) issues.push({ path: "relation", message: "Choose a relation." });
  if (issues.length > 0) return { issues };

  if (traveller) {
    const parsed = updateTravellerRequestSchema.safeParse(editRaw(values, traveller));
    if (!parsed.success) return { issues: zodIssuesToFieldErrors(parsed.error) };
    return { save: { kind: "edit", travellerId: traveller.id, body: parsed.data } };
  }
  const parsed = createTravellerRequestSchema.safeParse(createRaw(values));
  if (!parsed.success) return { issues: zodIssuesToFieldErrors(parsed.error) };
  return { save: { kind: "create", body: parsed.data } };
}

/**
 * Add or edit one traveller. The contract schemas decide the rules; the form only maps their messages
 * onto fields. Edit sends expectedVersion, so a stale copy answers 409 and nothing is overwritten.
 */
export function TravellerForm({
  customerId,
  traveller,
  onDone,
  onCancel,
}: {
  customerId: string;
  traveller?: Traveller;
  onDone: () => void;
  onCancel: () => void;
}) {
  const queryClient = useQueryClient();
  const form = useForm<TravellerFormValues>({ defaultValues: valuesFrom(traveller) });
  const { register, formState, setError } = form;
  const errors = formState.errors;
  const [formError, setFormError] = useState<string | undefined>();
  const [conflict, setConflict] = useState(false);

  const save = useMutation({
    mutationFn: (input: Save) =>
      input.kind === "create"
        ? crmApi.createTraveller(customerId, input.body)
        : crmApi.updateTraveller(input.travellerId, input.body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: crmKeys.travellersPrefix(customerId) });
      void queryClient.invalidateQueries({ queryKey: crmKeys.timelinePrefix(customerId) });
      onDone();
    },
  });

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(undefined);
    setConflict(false);
    const prepared = prepare(values, traveller);
    if ("issues" in prepared) {
      const unmatched = applyFieldIssues(prepared.issues, FIELDS, setError);
      setFormError(unmatched[0]);
      return;
    }
    try {
      await save.mutateAsync(prepared.save);
    } catch (error) {
      if (isVersionConflict(error)) {
        setConflict(true);
        return;
      }
      const unmatched =
        error instanceof ApiError ? applyFieldIssues(error.fieldErrors, FIELDS, setError) : [];
      // The traveller limit has its own copy; the server's sub-code text is not shown.
      setFormError(!isTravellerLimit(error) && unmatched[0] ? unmatched[0] : crmSaveMessage(error));
    }
  });

  const idPrefix = traveller ? `traveller-${traveller.id}` : "traveller-new";
  const nameId = `${idPrefix}-name`;
  const relationId = `${idPrefix}-relation`;
  const dobId = `${idPrefix}-dob`;
  const genderId = `${idPrefix}-gender`;
  const nationalityId = `${idPrefix}-nationality`;

  return (
    <form
      onSubmit={(event) => void onSubmit(event)}
      noValidate
      aria-label={traveller ? `Edit ${traveller.name}` : "Add traveller"}
      className="space-y-4 rounded-md border border-border bg-muted/40 p-4"
    >
      {conflict ? (
        <div role="alert" className="space-y-2 text-sm">
          <p className="font-medium text-danger">{RECORD_CONFLICT_MESSAGE}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              void queryClient.invalidateQueries({
                queryKey: crmKeys.travellersPrefix(customerId),
              })
            }
          >
            Reload latest
          </Button>
        </div>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <CrmField id={nameId} label="Name" error={errors.name?.message}>
          <Input
            {...fieldProps(nameId, errors.name?.message)}
            autoComplete="off"
            {...register("name")}
          />
        </CrmField>
        <CrmField id={relationId} label="Relation" error={errors.relation?.message}>
          <Select {...fieldProps(relationId, errors.relation?.message)} {...register("relation")}>
            <option value="">Choose a relation</option>
            {TRAVELLER_RELATIONS.map((value) => (
              <option key={value} value={value}>
                {RELATION_LABELS[value]}
              </option>
            ))}
          </Select>
        </CrmField>
        <CrmField id={dobId} label="Date of birth (optional)" error={errors.dob?.message}>
          <Input {...fieldProps(dobId, errors.dob?.message)} type="date" {...register("dob")} />
        </CrmField>
        <CrmField id={genderId} label="Gender (optional)" error={errors.gender?.message}>
          <Select {...fieldProps(genderId, errors.gender?.message)} {...register("gender")}>
            <option value="">Not specified</option>
            {TRAVELLER_GENDERS.map((value) => (
              <option key={value} value={value}>
                {GENDER_LABELS[value]}
              </option>
            ))}
          </Select>
        </CrmField>
        <CrmField
          id={nationalityId}
          label="Nationality, 2-letter code (optional)"
          error={errors.nationality?.message}
        >
          <Input
            {...fieldProps(nationalityId, errors.nationality?.message)}
            autoComplete="off"
            placeholder="IN"
            maxLength={2}
            {...register("nationality")}
          />
        </CrmField>
      </div>
      {formError ? (
        <p role="alert" className="text-sm text-danger">
          {formError}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving..." : traveller ? "Save traveller" : "Add traveller"}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
