import type { CreateNoteRequest, Note } from "@ghar/contracts";
import type { QueryKey } from "@tanstack/react-query";
import { crmApi, type NotePage } from "../../api/crm-api";
import { crmKeys } from "../crm-query-keys";

/**
 * Where a notes section reads and writes its notes. The customer page uses the CRM-3 customer endpoints;
 * the enquiry page passes the CRM-4 enquiry endpoints. Editing always goes through PATCH /notes/:id.
 */
export interface NotesSource {
  /** Section and form id prefix (DOM ids must stay unique on the page). */
  sectionId: string;
  queryKey: QueryKey;
  /** Query keys refreshed after a note is added (the list and the parent's timeline). */
  refresh: QueryKey[];
  list: (cursor: string | undefined, signal: AbortSignal) => Promise<NotePage>;
  create: (body: CreateNoteRequest) => Promise<Note>;
}

export function customerNotesSource(customerId: string): NotesSource {
  return {
    sectionId: "customer-notes",
    queryKey: crmKeys.notes(customerId),
    refresh: [crmKeys.notes(customerId), crmKeys.timelinePrefix(customerId)],
    list: (cursor, signal) => crmApi.listNotes(customerId, cursor, signal),
    create: (body) => crmApi.createNote(customerId, body),
  };
}
