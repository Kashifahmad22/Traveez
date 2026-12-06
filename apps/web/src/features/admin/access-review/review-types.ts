import type { AdminApi } from "../api/admin-api";

/** The access review as the API returns it (GET /access-review/employees/:id). Inferred from the client. */
export type AccessReview = Awaited<ReturnType<AdminApi["getAccessReview"]>>;
