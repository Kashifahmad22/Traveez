import { permissionKey } from "@ghar/contracts";
import type { RouteObject } from "react-router";
import { RequirePermission } from "@/app/shell/require-permission";
import { EnquiryDetailPage } from "./detail/enquiry-detail-page";
import { CreateEnquiryPage, EditEnquiryPage } from "./forms/enquiry-form-pages";
import { EnquiryListPage } from "./list/enquiry-list-page";

/**
 * CRM-4 screens keyed by the nav item path (/sales/enquiries, enquiries.view). Same shape as the customer
 * routes: the list's gate wraps these children.
 */
export const ENQUIRY_ROUTES: Readonly<Record<string, RouteObject[]>> = {
  "/sales/enquiries": [
    { index: true, element: <EnquiryListPage /> },
    { path: ":enquiryId", element: <EnquiryDetailPage /> },
  ],
};

/**
 * Create and edit forms sit outside the list's gate, each with its own key: the API lets an enquiries.create
 * holder create an enquiry, and an enquiries.edit holder edit one, without enquiries.view on the list.
 */
export const ENQUIRY_STANDALONE_ROUTES: readonly RouteObject[] = [
  {
    path: "/sales/enquiries/new",
    element: (
      <RequirePermission gate={{ key: permissionKey("enquiries", "create") }}>
        <CreateEnquiryPage />
      </RequirePermission>
    ),
  },
  {
    path: "/sales/enquiries/:enquiryId/edit",
    element: (
      <RequirePermission gate={{ key: permissionKey("enquiries", "edit") }}>
        <EditEnquiryPage />
      </RequirePermission>
    ),
  },
];
