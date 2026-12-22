import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  DESTINATION_TYPES,
  destinationParentAllowed,
  type CreateDestinationRequest,
  type Destination,
  type DestinationType,
  type UpdateDestinationRequest,
} from "@ghar/contracts";
import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { DESTINATION_TYPE_LABELS } from "@/features/destinations/labels";
import { destinationsApi } from "@/features/destinations/api/destinations-api";
import { destinationKeys } from "@/features/destinations/query-keys";
import { destinationMutationMessage } from "@/features/destinations/messages";
import { DestinationParentPicker } from "./destination-parent-picker";
import {
  buildCreateDestinationBody,
  buildUpdateDestinationBody,
  destinationFormValuesFrom,
  emptyDestinationFormValues,
  parentForType,
  type DestinationFormErrors,
  type DestinationFormValues,
} from "./destination-form-values";

export type DestinationFormDialogProps =
  | { mode: "create"; onClose: () => void; onSaved: (message: string) => void }
  | {
      mode: "edit";
      destination: Destination;
      onClose: () => void;
      onSaved: (message: string) => void;
    };

/**
 * Add a destination, or edit its name, parent and other names. Type and country are fixed once a place exists.
 * Checked with the contract schemas before sending; the API's business rules show their copy in the dialog.
 */
export function DestinationFormDialog(props: DestinationFormDialogProps) {
  const { onClose, onSaved } = props;
  const destination = props.mode === "edit" ? props.destination : undefined;
  const isEdit = destination !== undefined;
  const queryClient = useQueryClient();
  const [values, setValues] = useState<DestinationFormValues>(() =>
    destination ? destinationFormValuesFrom(destination) : emptyDestinationFormValues(),
  );
  const [errors, setErrors] = useState<DestinationFormErrors>({});
  const [formError, setFormError] = useState<string | undefined>();
  const ids = {
    type: useId(),
    name: useId(),
    countryCode: useId(),
    parent: useId(),
    aliases: useId(),
  };
  const isCountry = values.type === "COUNTRY";

  function afterSave(message: string) {
    void queryClient.invalidateQueries({ queryKey: destinationKeys.all });
    onSaved(message);
  }

  const create = useMutation({
    mutationFn: (body: CreateDestinationRequest) => destinationsApi.create(body),
    onSuccess: () => afterSave("Destination added."),
    onError: (error) => setFormError(destinationMutationMessage(error)),
  });
  const update = useMutation({
    mutationFn: (body: UpdateDestinationRequest) =>
      destinationsApi.update(destination?.id ?? "", body),
    onSuccess: () => afterSave("Destination updated."),
    onError: (error) => setFormError(destinationMutationMessage(error)),
  });
  const pending = create.isPending || update.isPending;

  function set<K extends keyof DestinationFormValues>(field: K, value: DestinationFormValues[K]) {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
    setFormError(undefined);
  }

  function changeType(type: DestinationType) {
    setValues((current) => ({
      ...current,
      type,
      countryCode: type === "COUNTRY" ? current.countryCode : "",
      parent: parentForType(current.parent, type, destinationParentAllowed),
    }));
    setErrors({});
    setFormError(undefined);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (destination && isEdit) {
      const built = buildUpdateDestinationBody(values, destination);
      if (!built.ok) {
        setErrors(built.errors);
        return;
      }
      if (built.body === undefined) {
        onClose();
        return;
      }
      setErrors({});
      update.mutate(built.body);
      return;
    }
    const built = buildCreateDestinationBody(values);
    if (!built.ok) {
      setErrors(built.errors);
      return;
    }
    setErrors({});
    create.mutate(built.body);
  }

  const describedBy = (field: keyof DestinationFormErrors, id: string) =>
    errors[field] ? { "aria-invalid": true as const, "aria-describedby": `${id}-error` } : {};

  const title = isEdit ? "Edit destination" : "Add destination";
  const description = destination
    ? `${DESTINATION_TYPE_LABELS[destination.type]}: ${destination.path}`
    : "Places the agency sells. Countries carry a code; other places sit inside a place of a higher level.";

  return (
    <Dialog open onClose={onClose} size="lg" title={title} description={description}>
      <form noValidate onSubmit={submit} className="space-y-4" aria-label={title}>
        <div className="grid gap-4 sm:grid-cols-2">
          {isEdit ? null : (
            <div className="space-y-1.5">
              <Label htmlFor={ids.type}>Type</Label>
              <Select
                id={ids.type}
                value={values.type}
                onChange={(event) => changeType(event.target.value as DestinationType)}
                {...describedBy("type", ids.type)}
              >
                {DESTINATION_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {DESTINATION_TYPE_LABELS[type]}
                  </option>
                ))}
              </Select>
              <FieldError id={`${ids.type}-error`} message={errors.type} />
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor={ids.name}>Name</Label>
            <Input
              id={ids.name}
              value={values.name}
              maxLength={80}
              onChange={(event) => set("name", event.target.value)}
              {...describedBy("name", ids.name)}
            />
            <FieldError id={`${ids.name}-error`} message={errors.name} />
          </div>
          {isCountry && !isEdit ? (
            <div className="space-y-1.5">
              <Label htmlFor={ids.countryCode}>Country code</Label>
              <p className="text-xs text-muted-foreground">Two letters, for example IN.</p>
              <Input
                id={ids.countryCode}
                value={values.countryCode}
                maxLength={2}
                autoComplete="off"
                onChange={(event) => set("countryCode", event.target.value.toUpperCase())}
                {...describedBy("countryCode", ids.countryCode)}
              />
              <FieldError id={`${ids.countryCode}-error`} message={errors.countryCode} />
            </div>
          ) : null}
          {isCountry ? null : (
            <div className="space-y-1.5 sm:col-span-2">
              <DestinationParentPicker
                id={ids.parent}
                childType={values.type}
                excludeId={destination?.id}
                value={values.parent}
                onChange={(parent) => set("parent", parent)}
                error={errors.parentId}
              />
            </div>
          )}
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor={ids.aliases}>Other names (comma separated)</Label>
            <p className="text-xs text-muted-foreground">
              Spellings and nicknames that help search find this place. Up to 10.
            </p>
            <Input
              id={ids.aliases}
              value={values.aliases}
              onChange={(event) => set("aliases", event.target.value)}
              {...describedBy("aliases", ids.aliases)}
            />
            <FieldError id={`${ids.aliases}-error`} message={errors.aliases} />
          </div>
        </div>
        {formError ? (
          <p role="alert" className="text-sm text-danger">
            {formError}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? "Saving..." : isEdit ? "Save changes" : "Save destination"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
