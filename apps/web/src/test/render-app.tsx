import { render } from "@testing-library/react";
import { RouterProvider } from "react-router";
import { AppProviders } from "@/app/providers";
import { createAppRouter } from "@/app/router";
import { CSRF_COOKIE_NAME } from "@ghar/contracts";
import { createQueryClient } from "@/lib/query-client";
import { TEST_CSRF_TOKEN } from "./fixtures";

/**
 * Renders the whole app at `path` with a fresh query cache and router. The CSRF cookie is set so
 * mutations do not need a GET /auth/csrf round trip (the cookie itself is cleared after each test).
 */
export function renderApp(path: string) {
  document.cookie = `${CSRF_COOKIE_NAME}=${TEST_CSRF_TOKEN}; path=/`;
  window.history.replaceState(null, "", path);
  const queryClient = createQueryClient();
  const router = createAppRouter();
  const utils = render(
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return { ...utils, queryClient, router };
}
