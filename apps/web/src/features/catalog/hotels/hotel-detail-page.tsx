import { useQuery, useQueryClient } from "@tanstack/react-query";
import { idSchema, type HotelDetail } from "@ghar/contracts";
import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { NotFoundState } from "@/components/states/not-found-state";
import { Badge } from "@/components/ui/badge";
import { Tabs } from "@/components/ui/tabs";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { displayPhone } from "@/features/customers/labels";
import { formatDate } from "@/lib/format-date";
import { hotelsApi } from "../api/catalog-api";
import { AvailabilitySection } from "../availability/availability-section";
import { ContractsSection } from "../contracts/contracts-section";
import { RatesSection } from "../rates/rates-section";
import { RoomsSection } from "../rooms/rooms-section";
import { HOTEL_CATEGORY_LABELS, MEAL_PLAN_LABELS } from "../labels";
import { catalogKeys } from "../query-keys";
import { LifecycleActions } from "../shared/lifecycle-actions";
import { DetailItem, DetailSection } from "../shared/detail-parts";
import { HOTELS_PATH } from "./hotel-list-page";
import {
  HOTEL_TAB_LABELS,
  resolveHotelTab,
  visibleHotelTabs,
  type HotelTab,
} from "./hotel-detail-tabs";

/**
 * One hotel property. A missing or out-of-scope id answers 404 and shows the same not-found view.
 * Internal notes are shown to people who can open the record; they never reach the selection screen.
 */
export function HotelDetailPage() {
  const { hotelId = "" } = useParams();
  const validId = idSchema.safeParse(hotelId).success;
  const detail = useQuery({
    queryKey: catalogKeys.hotels.detail(hotelId),
    queryFn: ({ signal }) => hotelsApi.get(hotelId, signal),
    enabled: validId,
  });

  if (!validId) return <NotFoundState />;
  if (detail.isPending) return <LoadingState label="Loading hotel property" />;
  if (detail.isError) {
    return <ApiErrorView error={detail.error} onRetry={() => void detail.refetch()} />;
  }
  return <HotelView hotel={detail.data} />;
}

function HotelView({ hotel }: { hotel: HotelDetail }) {
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<string | undefined>();

  function settle(updated: HotelDetail, message: string) {
    queryClient.setQueryData(catalogKeys.hotels.detail(updated.id), updated);
    void queryClient.invalidateQueries({ queryKey: catalogKeys.hotels.lists });
    void queryClient.invalidateQueries({ queryKey: catalogKeys.selection.root });
    setNotice(message);
  }

  const user = useAuthenticatedUser();
  const tabs = visibleHotelTabs(user);
  const [params, setParams] = useSearchParams();
  const tab = resolveHotelTab(params.get("tab"), tabs);
  const canEdit = hotel.allowedActions.includes("edit");

  function selectTab(next: HotelTab) {
    setParams(next === "details" ? {} : { tab: next }, { replace: true });
  }

  return (
    <section className="max-w-5xl space-y-6" aria-labelledby="hotel-heading">
      <Link to={HOTELS_PATH} className="text-sm text-accent hover:underline">
        ← Back to hotel properties
      </Link>
      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h1 id="hotel-heading" className="text-2xl font-semibold text-foreground">
            {hotel.name}
          </h1>
          {hotel.starCategory ? <Badge>{HOTEL_CATEGORY_LABELS[hotel.starCategory]}</Badge> : null}
          {hotel.archived ? (
            <Badge tone="danger">Archived</Badge>
          ) : (
            <Badge tone="success">Active</Badge>
          )}
        </div>
        <p className="text-sm text-muted-foreground">Owner: {hotel.owner.name}</p>
      </header>

      <LifecycleActions
        noun="hotel property"
        record={hotel}
        editHref={`${HOTELS_PATH}/${hotel.id}/edit`}
        archive={(id, reason) => hotelsApi.archive(id, reason)}
        restore={(id, reason) => hotelsApi.restore(id, reason)}
        onChanged={settle}
        onRuleError={() =>
          void queryClient.invalidateQueries({ queryKey: catalogKeys.hotels.detail(hotel.id) })
        }
      />
      {notice ? (
        <p role="status" className="text-sm text-success">
          {notice}
        </p>
      ) : null}

      <Tabs
        idPrefix="hotel-tabs"
        label="Hotel sections"
        tabs={tabs.map((id) => ({ id, label: HOTEL_TAB_LABELS[id] }))}
        value={tab}
        onValueChange={selectTab}
      >
        {tab === "details" ? <HotelDetails hotel={hotel} /> : null}
        {tab === "rooms" ? <RoomsSection hotel={hotel} canEdit={canEdit} /> : null}
        {tab === "availability" ? <AvailabilitySection hotel={hotel} canEdit={canEdit} /> : null}
        {tab === "contracts" ? <ContractsSection hotel={hotel} canEdit={canEdit} /> : null}
        {tab === "rates" ? <RatesSection hotel={hotel} canEdit={canEdit} /> : null}
      </Tabs>
    </section>
  );
}

function HotelDetails({ hotel }: { hotel: HotelDetail }) {
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <DetailSection title="Property">
        <DetailItem label="Supplier" value={hotel.supplier.name} />
        <DetailItem
          label="Supplier status"
          value={hotel.supplier.archived ? "Archived" : "Active"}
        />
        <DetailItem
          label="Category"
          value={hotel.starCategory ? HOTEL_CATEGORY_LABELS[hotel.starCategory] : null}
        />
        <DetailItem label="Owner" value={hotel.owner.name} />
        <DetailItem label="Created" value={formatDate(hotel.createdAt)} />
        <DetailItem label="Last updated" value={formatDate(hotel.updatedAt)} />
      </DetailSection>

      <DetailSection title="Location">
        <DetailItem label="Address" value={hotel.addressLine} wide />
        <DetailItem label="City" value={hotel.city} />
        <DetailItem label="State code" value={hotel.stateCode} />
        <DetailItem label="Country" value={hotel.country} />
      </DetailSection>

      <DetailSection title="Contact and stay">
        <DetailItem
          label="Phone"
          value={hotel.contactPhoneE164 ? displayPhone(hotel.contactPhoneE164) : null}
        />
        <DetailItem label="Email" value={hotel.contactEmail} />
        <DetailItem label="Check-in" value={hotel.checkInTime} />
        <DetailItem label="Check-out" value={hotel.checkOutTime} />
      </DetailSection>

      <DetailSection title="Offer">
        <DetailItem label="Description" value={hotel.description} wide />
        <DetailItem
          label="Amenities"
          value={hotel.amenities.length > 0 ? hotel.amenities.join(", ") : null}
          wide
        />
        <DetailItem
          label="Meal plans"
          value={
            hotel.mealPlans.length > 0
              ? hotel.mealPlans.map((plan) => MEAL_PLAN_LABELS[plan]).join(", ")
              : null
          }
          wide
        />
      </DetailSection>

      <DetailSection
        title="Internal notes"
        note="For the team only. Not shown to sales staff picking hotels."
        wide
      >
        <DetailItem label="Notes" value={hotel.internalNotes} wide />
      </DetailSection>
    </div>
  );
}
