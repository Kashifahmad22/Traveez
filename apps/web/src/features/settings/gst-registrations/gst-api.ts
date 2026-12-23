import {
  gstRegistrationSchema,
  setRegistrationAddressRequestSchema,
  type GstRegistration,
} from "@ghar/contracts";
import { z } from "zod";
import type { ApiClient } from "@/lib/api/client";
import { apiClient } from "@/lib/api/instance";

/**
 * GET /gst-registrations returns the organisation's registrations as a bare array (newest default first). The
 * contract exports the item schema only, so the list shape is declared here from the same item schema.
 */
export const gstRegistrationListSchema = z.array(gstRegistrationSchema);
export type GstRegistrationListItem = GstRegistration;

export type SetRegistrationAddressBody = z.infer<typeof setRegistrationAddressRequestSchema>;

export const GST_REGISTRATIONS_KEY = ["settings", "gst-registrations"] as const;

/** GST registration endpoints used by the settings screen (FIN-004; contract: packages/contracts/src/invoices.ts). */
export function createGstRegistrationsApi(client: ApiClient) {
  return {
    /** GET /gst-registrations [gst.view]. */
    list(signal?: AbortSignal): Promise<GstRegistration[]> {
      return client.get("/gst-registrations", gstRegistrationListSchema, { signal });
    },
    /** PUT /gst-registrations/:id/address [gst.edit]. Append-only: the latest address is the one used. */
    setAddress(registrationId: string, body: SetRegistrationAddressBody): Promise<GstRegistration> {
      return client.request(`/gst-registrations/${encodeURIComponent(registrationId)}/address`, {
        method: "PUT",
        body: setRegistrationAddressRequestSchema.parse(body),
        schema: gstRegistrationSchema,
      });
    },
  };
}

export type GstRegistrationsApi = ReturnType<typeof createGstRegistrationsApi>;
export const gstRegistrationsApi: GstRegistrationsApi = createGstRegistrationsApi(apiClient);
