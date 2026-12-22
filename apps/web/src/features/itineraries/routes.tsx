import type { RouteObject } from "react-router";
import { ItineraryEditorPage } from "./editor/itinerary-editor-page";
import { ItineraryIndexPage } from "./index-page";
import { ITINERARIES_PATH, TEMPLATES_PATH } from "./paths";
import { ItineraryTemplateDetailPage } from "./templates/template-detail-page";
import { ItineraryTemplateListPage } from "./templates/template-list-page";

/**
 * Screens keyed by the nav item path (/trips/itineraries and /trips/itinerary-templates, itineraries.view). The
 * editors are children of their nav item, so the same gate covers them. Every request they make is still checked by
 * the API.
 */
export const ITINERARY_FEATURE_ROUTES: Readonly<Record<string, RouteObject[]>> = {
  [ITINERARIES_PATH]: [
    { index: true, element: <ItineraryIndexPage /> },
    { path: ":itineraryId", element: <ItineraryEditorPage /> },
  ],
  [TEMPLATES_PATH]: [
    { index: true, element: <ItineraryTemplateListPage /> },
    { path: ":templateId", element: <ItineraryTemplateDetailPage /> },
  ],
};
