import { useMutation } from "@tanstack/react-query";
import { MAX_ITINERARY_DAYS, replaceItineraryDaysRequestSchema } from "@ghar/contracts";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api/errors";
import type { ReplaceDaysInput } from "../api/itineraries-api";
import { ConflictNotice } from "./conflict-notice";
import { DayCard } from "./day-card";
import {
  addDay,
  daysSignature,
  draftFromDays,
  dayPlanPayload,
  moveDay,
  removeDay,
  type DayDraft,
  type PlanDaySource,
} from "./day-draft";
import { planErrorsFrom, planKeyFor, type PlanErrors } from "./day-errors";

export interface DayPlanEditorProps {
  /** The saved plan. The draft starts from it; a new draft starts when the editor is mounted again. */
  days: readonly PlanDaySource[];
  /** The version the plan was loaded at; every save sends it as expectedVersion. */
  version: number;
  readOnly: boolean;
  onDirtyChange: (dirty: boolean) => void;
  /** Discards the draft and loads the latest saved version (the parent re-mounts this editor). */
  onReload: () => void;
  /** Sends the whole plan. Resolves with the saved plan; rejects with the API error. */
  save: (body: ReplaceDaysInput) => Promise<{ days: readonly PlanDaySource[] }>;
  /** Copy for a failed save that is not a conflict or a position error. Server text is never shown raw. */
  errorMessage: (error: unknown) => string;
  /** Button and notice copy. Itineraries say "Save draft" and "Day plan saved."; templates say "Save days". */
  saveLabel?: string;
  savedMessage?: string;
  /** Names the record in the conflict notice ("option" by default). */
  subject?: string;
}

/**
 * The day plan, shared by itinerary options (ENG-2) and templates (ENG-3). The whole plan is sent with expectedVersion.
 * Edits stay on screen after a failed save; a 409 keeps them and offers "Reload latest", which discards them.
 */
export function DayPlanEditor({
  days: savedDays,
  version,
  readOnly,
  onDirtyChange,
  onReload,
  save,
  errorMessage,
  saveLabel = "Save draft",
  savedMessage = "Day plan saved.",
  subject,
}: DayPlanEditorProps) {
  const [days, setDays] = useState<DayDraft[]>(() => draftFromDays(savedDays));
  const [baseline, setBaseline] = useState(() => daysSignature(days));
  const [plan, setPlan] = useState<PlanErrors>({ errors: {} });
  const [conflict, setConflict] = useState(false);
  const [notice, setNotice] = useState<string | undefined>();
  const dirty = daysSignature(days) !== baseline;

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  /** Any change clears the errors: their positions refer to the plan that was sent. */
  function edit(next: DayDraft[]) {
    setDays(next);
    setPlan({ errors: {} });
    setNotice(undefined);
  }

  const saveMutation = useMutation({
    mutationFn: (body: ReplaceDaysInput) => save(body),
    onSuccess: (updated) => {
      const next = draftFromDays(updated.days);
      setDays(next);
      setBaseline(daysSignature(next));
      setPlan({ errors: {} });
      setConflict(false);
      setNotice(savedMessage);
    },
    onError: (error) => {
      setNotice(undefined);
      if (error instanceof ApiError && error.status === 409) {
        setConflict(true);
        return;
      }
      if (error instanceof ApiError) {
        const positional = error.fieldErrors.filter((f) => planKeyFor(f.path) !== undefined);
        if (positional.length > 0) {
          setPlan(
            planErrorsFrom(
              positional.map((f) => ({ path: f.path, code: f.code, message: f.message })),
            ),
          );
          return;
        }
      }
      setPlan({ errors: {}, formMessage: errorMessage(error) });
    },
  });

  function saveDraft() {
    const body = { expectedVersion: version, days: dayPlanPayload(days) };
    const checked = replaceItineraryDaysRequestSchema.safeParse(body);
    if (!checked.success) {
      setPlan(
        planErrorsFrom(
          checked.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        ),
      );
      setNotice(undefined);
      return;
    }
    setPlan({ errors: {} });
    setConflict(false);
    saveMutation.mutate(body);
  }

  const canAddDay = days.length < MAX_ITINERARY_DAYS;
  const saving = saveMutation.isPending;

  return (
    <section aria-labelledby="day-plan-heading" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="day-plan-heading" className="text-lg font-semibold text-foreground">
          Day plan
        </h2>
        {readOnly ? null : (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={!canAddDay || saving}
              onClick={() => edit(addDay(days))}
            >
              Add day
            </Button>
            <Button type="button" disabled={saving} onClick={saveDraft}>
              {saving ? "Saving..." : saveLabel}
            </Button>
          </div>
        )}
      </div>
      {!readOnly && !canAddDay ? (
        <p className="text-sm text-muted-foreground">
          A plan can hold up to {MAX_ITINERARY_DAYS} days.
        </p>
      ) : null}
      {conflict ? <ConflictNotice onReload={onReload} subject={subject} /> : null}
      {plan.formMessage ? (
        <p role="alert" className="text-sm text-danger">
          {plan.formMessage}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="text-sm text-success">
          {notice}
        </p>
      ) : null}

      <fieldset disabled={saving} className="space-y-4">
        <legend className="sr-only">Days of the plan</legend>
        {days.length === 0 ? (
          <p className="rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
            {readOnly ? "This plan has no days yet." : "No days yet. Add a day to start the plan."}
          </p>
        ) : (
          days.map((day, index) => (
            <DayCard
              key={day.key}
              day={day}
              index={index}
              dayCount={days.length}
              errors={plan.errors}
              readOnly={readOnly}
              onChange={(next) => edit(days.map((d, i) => (i === index ? next : d)))}
              onMove={(step) => edit(moveDay(days, index, step))}
              onRemove={() => edit(removeDay(days, index))}
            />
          ))
        )}
      </fieldset>
    </section>
  );
}
