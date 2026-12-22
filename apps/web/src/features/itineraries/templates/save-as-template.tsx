import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  hasPermission,
  permissionKey,
  type ItineraryDetail,
  type ItineraryTemplateDetail,
} from "@ghar/contracts";
import { useId, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { itineraryTemplatesApi, type CreateTemplateInput } from "../api/templates-api";
import { itineraryTemplatePath } from "../paths";
import { templateKeys } from "../query-keys";
import { buildSaveTemplateBody, type FormErrors, type SaveTemplateValues } from "./form-values";
import { templateMutationMessage } from "./messages";

/**
 * "Save as template" on an itinerary option. Shown only with itineraries.create (cosmetic; the API checks the
 * request). The template copies the option's destinations, nights, summary, inclusions, exclusions and day plan.
 */
export function SaveAsTemplateControl({ itinerary }: { itinerary: ItineraryDetail }) {
  const user = useAuthenticatedUser();
  const [open, setOpen] = useState(false);
  if (!hasPermission(user, permissionKey("itineraries", "create"))) return null;
  return (
    <>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        Save as template
      </Button>
      {open ? <SaveAsTemplateDialog itinerary={itinerary} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

export function SaveAsTemplateDialog({
  itinerary,
  onClose,
}: {
  itinerary: ItineraryDetail;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const ids = { name: useId(), description: useId(), tags: useId() };
  const [values, setValues] = useState<SaveTemplateValues>({ name: "", description: "", tags: "" });
  const [errors, setErrors] = useState<FormErrors<keyof SaveTemplateValues>>({});
  const [formError, setFormError] = useState<string | undefined>();
  const [saved, setSaved] = useState<ItineraryTemplateDetail | undefined>();

  const save = useMutation({
    mutationFn: (body: CreateTemplateInput) => itineraryTemplatesApi.createFromOption(body),
    onSuccess: (created) => {
      queryClient.setQueryData(templateKeys.detail(created.id), created);
      void queryClient.invalidateQueries({ queryKey: templateKeys.lists });
      setSaved(created);
    },
    onError: (error) => setFormError(templateMutationMessage(error)),
  });

  function set<K extends keyof SaveTemplateValues>(field: K, value: string) {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(undefined);
    const built = buildSaveTemplateBody(values, itinerary.id);
    if (!built.ok) {
      setErrors(built.errors);
      return;
    }
    setErrors({});
    save.mutate(built.body);
  }

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title="Save as template"
      description="Copies this option's destinations, nights, summary, inclusions, exclusions and day plan. Dates, travellers and prices are not copied."
    >
      {saved ? (
        <div className="space-y-4">
          <p role="status" className="text-sm text-success">
            Saved as a template.{" "}
            <Link
              to={itineraryTemplatePath(saved.id)}
              className="font-medium text-accent underline"
            >
              Open the template
            </Link>
          </p>
          <div className="flex justify-end">
            <Button type="button" variant="outline" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      ) : (
        <form noValidate onSubmit={submit} className="space-y-4" aria-label="Save as template">
          <div className="space-y-1.5">
            <Label htmlFor={ids.name}>Template name</Label>
            <Input
              id={ids.name}
              value={values.name}
              maxLength={120}
              onChange={(e) => set("name", e.target.value)}
              aria-invalid={errors.name ? true : undefined}
              aria-describedby={errors.name ? `${ids.name}-error` : undefined}
            />
            <FieldError id={`${ids.name}-error`} message={errors.name} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={ids.description}>Description</Label>
            <Textarea
              id={ids.description}
              value={values.description}
              maxLength={4000}
              onChange={(e) => set("description", e.target.value)}
              aria-invalid={errors.description ? true : undefined}
              aria-describedby={errors.description ? `${ids.description}-error` : undefined}
            />
            <FieldError id={`${ids.description}-error`} message={errors.description} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={ids.tags}>Tags (comma separated)</Label>
            <Input
              id={ids.tags}
              value={values.tags}
              onChange={(e) => set("tags", e.target.value)}
              aria-invalid={errors.tags ? true : undefined}
              aria-describedby={errors.tags ? `${ids.tags}-error` : undefined}
            />
            <FieldError id={`${ids.tags}-error`} message={errors.tags} />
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
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? "Saving..." : "Save template"}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
