import { QueryClient } from "@tanstack/react-query";
import { ApiError } from "./api/errors";

/**
 * Global query defaults. Client errors (400-499) are never retried: they will not change on a
 * retry, and a 401 must reach the auth layer immediately. Other failures get two retries.
 * Mutations are never retried.
 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: (failureCount, error) => {
          if (error instanceof ApiError && error.status >= 400 && error.status <= 499) return false;
          return failureCount < 2;
        },
      },
      mutations: { retry: false },
    },
  });
}
