/**
 * TanStack Query keys for CRM-3. Every key sits under `["customers", "crm"]`, and the timeline keeps
 * its `["customers", "timeline", customerId]` prefix, so CRM writes can refresh both.
 */
export const crmKeys = {
  travellers: (customerId: string, includeArchived: boolean) =>
    ["customers", "crm", "travellers", customerId, includeArchived] as const,
  travellersPrefix: (customerId: string) => ["customers", "crm", "travellers", customerId] as const,
  preferences: (customerId: string) => ["customers", "crm", "preferences", customerId] as const,
  interactions: (customerId: string) => ["customers", "crm", "interactions", customerId] as const,
  notes: (customerId: string) => ["customers", "crm", "notes", customerId] as const,
  timelinePrefix: (customerId: string) => ["customers", "timeline", customerId] as const,
};
