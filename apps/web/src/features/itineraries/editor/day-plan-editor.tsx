import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  MAX_ITINERARY_DAYS,
  replaceItineraryDaysRequestSchema,
  type ItineraryDetail,
} from "@ghar/contracts";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api/errors";
import { itinerariesApi, type ReplaceDaysInput } from "../api/itineraries-api";
import { itineraryKeys } from "../query-keys";
import { itineraryMutationMessage } from "../messages";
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
} from "./day-draft";
import { planErrorsFrom, type PlanErrors } from "./day-errors";

export interface DayPlanEditorProps {
  itinerary: ItineraryDetail;
  readOnly: boolean;
  onDirtyChange: (dirty: boolean) => void;
  /** Discards the draft and loads the latest saved version (the parent re-mounts this editor). */
  onReload: () => void;
}

/**
 * The day plan. The whole plan is sent with PUT /itineraries/:id/days and expectedVersion. Edits stay on screen
 * after a failed save; a 409 keeps them and offers "Reload latest", which discards them.
 */
export function DayPlanEditor({
  itinerary,
  readOnly,
  onDirtyChange,
  onReload,
}: DayPlanEditorProps) {
  const queryClient = useQueryClient();
  const [days, setDays] = useState<DayDraft[]>(() => draftFromDays(itinerary.days));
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

  const save = useMutation({
    mutationFn: (body: ReplaceDaysInput) => itinerariesApi.replaceDays(itinerary.id, body),
    onSuccess: (updated) => {
      queryClient.setQueryData(itineraryKeys.detail(updated.id), updated);
      void queryClient.invalidateQueries({ queryKey: itineraryKeys.lists });
      const next = draftFromDays(updated.days);
      setDays(next);
      setBaseline(daysSignature(next));
      setPlan({ errors: {} });
      setConflict(false);
      setNotice("Day plan saved.");
    },
    onError: (error) => {
      setNotice(undefined);
      if (error instanceof ApiError && error.status === 409) {
        setConflict(true);
        return;
      }
      if (error instanceof ApiError && error.fieldErrors.length > 0) {
        setPlan(
          planErrorsFrom(
            error.fieldErrors.map((f) => ({ path: f.path, code: f.code, message: f.message })),
          ),
        );
        return;
      }
      setPlan({ errors: {}, formMessage: itineraryMutationMessage(error) });
    },
  });

  function saveDraft() {
    const body = { expectedVersion: itinerary.version, days: dayPlanPayload(days) };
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
    save.mutate(body);
  }

  const canAddDay = days.length < MAX_ITINERARY_DAYS;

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
              disabled={!canAddDay || save.isPending}
              onClick={() => edit(addDay(days))}
            >
              Add day
            </Button>
            <Button type="button" disabled={save.isPending} onClick={saveDraft}>
              {save.isPending ? "Saving..." : "Save draft"}
            </Button>
          </div>
        )}
      </div>
      {!readOnly && !canAddDay ? (
        <p className="text-sm text-muted-foreground">
          A plan can hold up to {MAX_ITINERARY_DAYS} days.
        </p>
      ) : null}
      {conflict ? <ConflictNotice onReload={onReload} /> : null}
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

      <fieldset disabled={save.isPending} className="space-y-4">
        <legend className="sr-only">Days of the plan</legend>
        {days.length === 0 ? (
          <p className="rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
            {readOnly
              ? "This option has no days yet."
              : "No days yet. Add a day to start the plan."}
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
