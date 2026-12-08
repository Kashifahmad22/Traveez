import {
  createInteractionRequestSchema,
  createNoteRequestSchema,
  createTravellerRequestSchema,
  customerPreferencesSchema,
  interactionListResultSchema,
  interactionSchema,
  noteListResultSchema,
  noteSchema,
  putCustomerPreferencesRequestSchema,
  travellerListResultSchema,
  travellerSchema,
  travellerVersionRequestSchema,
  updateNoteRequestSchema,
  updateTravellerRequestSchema,
  type CreateInteractionRequest,
  type CreateNoteRequest,
  type CreateTravellerRequest,
  type CustomerPreferences,
  type Interaction,
  type Note,
  type PutCustomerPreferencesRequest,
  type Traveller,
  type UpdateNoteRequest,
  type UpdateTravellerRequest,
} from "@ghar/contracts";
import type { z } from "zod";
import type { ApiClient } from "@/lib/api/client";
import { apiClient } from "@/lib/api/instance";
import { toQueryString } from "./customers-api";

/**
 * CRM-3 endpoints (orchestrator-owned contract: packages/contracts/src/crm.ts, CRM_ROUTES). Every path
 * and method below is one of those routes. Requests are validated with the contract schema before
 * sending; responses are parsed against the same schemas, so an extra or missing field is an error.
 */

/** Page size for interaction and note lists (the server default, sent explicitly). */
export const CRM_PAGE_SIZE = 25;

export type TravellerList = z.output<typeof travellerListResultSchema>;
export type InteractionPage = z.output<typeof interactionListResultSchema>;
export type NotePage = z.output<typeof noteListResultSchema>;

const id = (value: string) => encodeURIComponent(value);

export function createCrmApi(client: ApiClient) {
  return {
    /** GET /customers/:id/travellers [customers.view]. Not paged. */
    listTravellers(
      customerId: string,
      includeArchived: boolean,
      signal?: AbortSignal,
    ): Promise<TravellerList> {
      return client.get(
        `/customers/${id(customerId)}/travellers${toQueryString({ includeArchived })}`,
        travellerListResultSchema,
        { signal },
      );
    },

    /** POST /customers/:id/travellers [customers.edit]. */
    createTraveller(customerId: string, body: CreateTravellerRequest): Promise<Traveller> {
      return client.post(
        `/customers/${id(customerId)}/travellers`,
        createTravellerRequestSchema.parse(body),
        travellerSchema,
      );
    },

    /** PATCH /travellers/:id [customers.edit]. Null clears an optional field. */
    updateTraveller(travellerId: string, body: UpdateTravellerRequest): Promise<Traveller> {
      return client.request(`/travellers/${id(travellerId)}`, {
        method: "PATCH",
        body: updateTravellerRequestSchema.parse(body),
        schema: travellerSchema,
      });
    },

    /** POST /travellers/:id/archive [customers.edit]. */
    archiveTraveller(travellerId: string, expectedVersion: number): Promise<Traveller> {
      return client.post(
        `/travellers/${id(travellerId)}/archive`,
        travellerVersionRequestSchema.parse({ expectedVersion }),
        travellerSchema,
      );
    },

    /** POST /travellers/:id/restore [customers.edit]. */
    restoreTraveller(travellerId: string, expectedVersion: number): Promise<Traveller> {
      return client.post(
        `/travellers/${id(travellerId)}/restore`,
        travellerVersionRequestSchema.parse({ expectedVersion }),
        travellerSchema,
      );
    },

    /** GET /customers/:id/preferences [customers.view]. Version 0 before the first save. */
    getPreferences(customerId: string, signal?: AbortSignal): Promise<CustomerPreferences> {
      return client.get(`/customers/${id(customerId)}/preferences`, customerPreferencesSchema, {
        signal,
      });
    },

    /** PUT /customers/:id/preferences [customers.edit]. The whole set plus expectedVersion. */
    savePreferences(
      customerId: string,
      body: PutCustomerPreferencesRequest,
    ): Promise<CustomerPreferences> {
      return client.request(`/customers/${id(customerId)}/preferences`, {
        method: "PUT",
        body: putCustomerPreferencesRequestSchema.parse(body),
        schema: customerPreferencesSchema,
      });
    },

    /** GET /customers/:id/interactions [crm.view]. `cursor` is the previous page's nextCursor. */
    listInteractions(
      customerId: string,
      cursor: string | undefined,
      signal?: AbortSignal,
    ): Promise<InteractionPage> {
      return client.get(
        `/customers/${id(customerId)}/interactions${toQueryString({ cursor, limit: CRM_PAGE_SIZE })}`,
        interactionListResultSchema,
        { signal },
      );
    },

    /** POST /customers/:id/interactions [crm.create]. Interactions are immutable: no update call. */
    logInteraction(customerId: string, body: CreateInteractionRequest): Promise<Interaction> {
      return client.post(
        `/customers/${id(customerId)}/interactions`,
        createInteractionRequestSchema.parse(body),
        interactionSchema,
      );
    },

    /** GET /customers/:id/notes [crm.view]. `cursor` is the previous page's nextCursor. */
    listNotes(
      customerId: string,
      cursor: string | undefined,
      signal?: AbortSignal,
    ): Promise<NotePage> {
      return client.get(
        `/customers/${id(customerId)}/notes${toQueryString({ cursor, limit: CRM_PAGE_SIZE })}`,
        noteListResultSchema,
        { signal },
      );
    },

    /** POST /customers/:id/notes [crm.create]. Visibility is always explicit. */
    createNote(customerId: string, body: CreateNoteRequest): Promise<Note> {
      return client.post(
        `/customers/${id(customerId)}/notes`,
        createNoteRequestSchema.parse(body),
        noteSchema,
      );
    },

    /** PATCH /notes/:id [crm.edit], author only (others get 404). */
    updateNote(noteId: string, body: UpdateNoteRequest): Promise<Note> {
      return client.request(`/notes/${id(noteId)}`, {
        method: "PATCH",
        body: updateNoteRequestSchema.parse(body),
        schema: noteSchema,
      });
    },
  };
}

export const crmApi = createCrmApi(apiClient);
