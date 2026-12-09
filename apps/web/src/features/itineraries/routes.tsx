import type { RouteObject } from "react-router";
import { ItineraryEditorPage } from "./editor/itinerary-editor-page";
import { ItineraryIndexPage } from "./index-page";
import { ITINERARIES_PATH } from "./paths";

/**
 * Screens keyed by the nav item path (/trips/itineraries, itineraries.view). The editor is a child of the nav
 * item, so the same gate covers it. Every request it makes is still checked by the API.
 */
export const ITINERARY_FEATURE_ROUTES: Readonly<Record<string, RouteObject[]>> = {
  [ITINERARIES_PATH]: [
    { index: true, element: <ItineraryIndexPage /> },
    { path: ":itineraryId", element: <ItineraryEditorPage /> },
  ],
};
