import {
  bookingScheduleSchema,
  dueInstalmentsPageSchema,
  setScheduleRequestSchema,
  type BookingSchedule,
  type DueInstalmentsPage,
  type SetScheduleRequest,
} from "@ghar/contracts";
import type { ApiClient } from "@/lib/api/client";
import { apiClient } from "@/lib/api/instance";

/** Query for the due list. `withinDays` is read by the server for "upcoming" only. */
export interface DueQuery {
  filter: "overdue" | "upcoming";
  withinDays: number;
  cursor?: string | undefined;
}

/**
 * FIN-002 instalment-schedule endpoints (orchestrator-owned contract: packages/contracts/src/schedules.ts, D-080).
 * Request bodies are validated with the contract schema before they are sent; responses are validated on arrival.
 * The UI never computes coverage, state, overdue amounts or the booking total: it shows what the API returns.
 */
export function createSchedulesApi(client: ApiClient) {
  const forBooking = (bookingId: string) => `/bookings/${encodeURIComponent(bookingId)}/schedule`;
  return {
    /** GET /bookings/:id/schedule [finance.view]. Current revision (or null) and the full history. */
    get(bookingId: string, signal?: AbortSignal): Promise<BookingSchedule> {
      return client.get(forBooking(bookingId), bookingScheduleSchema, { signal });
    },
    /** PUT /bookings/:id/schedule [finance.edit]. Stores the next revision and returns the new schedule. */
    set(bookingId: string, body: SetScheduleRequest): Promise<BookingSchedule> {
      return client.request(forBooking(bookingId), {
        method: "PUT",
        body: setScheduleRequestSchema.parse(body),
        schema: bookingScheduleSchema,
      });
    },
    /** GET /finance/instalments/due [finance.view]. One page of open instalments; `cursor` is the previous nextCursor. */
    due(query: DueQuery, signal?: AbortSignal): Promise<DueInstalmentsPage> {
      const params = new URLSearchParams({
        filter: query.filter,
        withinDays: String(query.withinDays),
      });
      if (query.cursor !== undefined) params.set("cursor", query.cursor);
      return client.get(`/finance/instalments/due?${params.toString()}`, dueInstalmentsPageSchema, {
        signal,
      });
    },
  };
}

export type SchedulesApi = ReturnType<typeof createSchedulesApi>;
export const schedulesApi: SchedulesApi = createSchedulesApi(apiClient);
