import type { NotesSource } from "@/features/customers/crm/notes/notes-source";
import { enquiriesApi } from "./api/enquiries-api";
import { enquiryKeys } from "./query-keys";

/**
 * Notes on an enquiry use the CRM-3 note views and the enquiry endpoints (GET and POST
 * /enquiries/:id/notes). Editing stays PATCH /notes/:id, which the shared notes form already uses.
 */
export function enquiryNotesSource(enquiryId: string): NotesSource {
  return {
    sectionId: "enquiry-notes",
    queryKey: enquiryKeys.notesPrefix(enquiryId),
    refresh: [enquiryKeys.notesPrefix(enquiryId), enquiryKeys.timelinePrefix(enquiryId)],
    list: (cursor, signal) => enquiriesApi.listNotes(enquiryId, cursor, signal),
    create: (body) => enquiriesApi.createNote(enquiryId, body),
  };
}
