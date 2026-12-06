import { type ApiClient, createApiClient } from "./client";
import type { ApiError } from "./errors";
import { type AuthApi, createAuthApi } from "./auth-api";

type AuthFailureListener = (error: ApiError) => void;

let authFailureListener: AuthFailureListener | undefined;

/**
 * Registered by the AuthProvider. Receives every 401 that the caller did not handle itself.
 * Pass undefined on unmount so a stale provider is never called.
 */
export function setAuthFailureListener(listener: AuthFailureListener | undefined): void {
  authFailureListener = listener;
}

/** The single API client for the app. Base URL is a same-origin path (see .env.example). */
export const apiClient: ApiClient = createApiClient({
  // An empty value falls back to "/api/v1" inside the client (resolveApiBaseUrl).
  baseUrl: (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? "",
  onAuthFailure: (error) => authFailureListener?.(error),
});

export const authApi: AuthApi = createAuthApi(apiClient);
