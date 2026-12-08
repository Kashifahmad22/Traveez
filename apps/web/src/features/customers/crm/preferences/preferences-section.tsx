import { useQuery } from "@tanstack/react-query";
import { hasPermission, permissionKey, type CustomerPreferences } from "@ghar/contracts";
import { useState } from "react";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Button } from "@/components/ui/button";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { formatDateTime } from "@/lib/format-date";
import { crmApi } from "../../api/crm-api";
import { CrmSection } from "../crm-section";
import {
  DIETARY_LABELS,
  HOTEL_LABELS,
  MEAL_LABELS,
  ROOM_LABELS,
  TRANSPORT_LABELS,
} from "../crm-labels";
import { crmKeys } from "../crm-query-keys";
import { PreferencesForm } from "./preferences-form";

/** The customer's travel preferences as one set (CRM-3). Editing needs customers.edit (cosmetic; the server decides). */
export function PreferencesSection({ customerId }: { customerId: string }) {
  const user = useAuthenticatedUser();
  const canEdit = hasPermission(user, permissionKey("customers", "edit"));
  const [editing, setEditing] = useState(false);

  const query = useQuery({
    queryKey: crmKeys.preferences(customerId),
    queryFn: ({ signal }) => crmApi.getPreferences(customerId, signal),
  });
  const prefs = query.data;

  let body;
  if (query.isPending) {
    body = <LoadingState label="Loading preferences" />;
  } else if (query.isError) {
    body = <ApiErrorView error={query.error} onRetry={() => void query.refetch()} />;
  } else if (prefs === undefined) {
    body = null;
  } else if (editing) {
    body = (
      <PreferencesForm
        key={prefs.version}
        customerId={customerId}
        prefs={prefs}
        onDone={() => setEditing(false)}
        onCancel={() => setEditing(false)}
      />
    );
  } else {
    body = <PreferencesView prefs={prefs} />;
  }

  return (
    <CrmSection
      id="customer-preferences"
      title="Travel preferences"
      action={
        canEdit && prefs && !editing ? (
          <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
            {prefs.version === 0 ? "Add preferences" : "Edit preferences"}
          </Button>
        ) : null
      }
    >
      {body}
    </CrmSection>
  );
}

function PreferencesView({ prefs }: { prefs: CustomerPreferences }) {
  const rows: [string, string | null][] = [
    ["Hotel category", prefs.hotelCategory ? HOTEL_LABELS[prefs.hotelCategory] : null],
    ["Room preference", prefs.roomPreference ? ROOM_LABELS[prefs.roomPreference] : null],
    ["Meal plan", prefs.mealPlan ? MEAL_LABELS[prefs.mealPlan] : null],
    ["Transport", prefs.transport ? TRANSPORT_LABELS[prefs.transport] : null],
    [
      "Dietary needs",
      prefs.dietary.length > 0 ? prefs.dietary.map((d) => DIETARY_LABELS[d]).join(", ") : null,
    ],
    ["Dietary notes", prefs.dietaryNotes],
    ["Interests", prefs.interests.length > 0 ? prefs.interests.join(", ") : null],
    ["Remarks", prefs.remarks],
  ];
  return (
    <div className="space-y-3">
      {prefs.version === 0 ? (
        <p className="text-sm text-muted-foreground">No preferences saved yet.</p>
      ) : null}
      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
        {rows.map(([label, value]) => (
          <div key={label} className="space-y-0.5">
            <dt className="text-xs font-medium uppercase text-muted-foreground">{label}</dt>
            <dd className="whitespace-pre-line text-sm text-foreground">{value ?? "Not set"}</dd>
          </div>
        ))}
      </dl>
      {prefs.updatedBy && prefs.updatedAt ? (
        <p className="text-xs text-muted-foreground">
          Last saved by {prefs.updatedBy.name} ·{" "}
          <time dateTime={prefs.updatedAt}>{formatDateTime(prefs.updatedAt)}</time>
        </p>
      ) : null}
    </div>
  );
}
