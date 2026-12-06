# Ghar Beyond web app (`@ghar/web`)

React 18 + TypeScript (strict) + Vite 7 SPA for the Ghar Beyond ERP. It talks only to the API through
`/api/v1`. Screens for later phases are placeholders; FE-001 covers sign-in, the app shell and access
handling.

## Scripts

Run from the repository root:

| Command | What it does |
| --- | --- |
| `pnpm --filter @ghar/web dev` | Vite dev server on port 5173 (strict), `/api` proxied to `API_PROXY_TARGET` |
| `pnpm --filter @ghar/web build` | Typecheck, then production build to `dist/` |
| `pnpm --filter @ghar/web preview` | Serves `dist/` on port 5173 with the same `/api` proxy |
| `pnpm --filter @ghar/web typecheck` | `tsc --noEmit` (covers `src`, `e2e` and the Playwright config) |
| `pnpm --filter @ghar/web test` | Unit and component tests (Vitest, Testing Library, MSW) |
| `pnpm --filter @ghar/web e2e` | Playwright E2E against a running stack (see below) |

Lint and format are run from the root: `npx eslint apps/web --max-warnings=0` and
`npx prettier --check apps/web`.

## Environment

Copy `.env.example` to `.env.local` in this directory. Never commit real values.

| Variable | Read by | Meaning |
| --- | --- | --- |
| `VITE_API_BASE_URL` | Browser bundle (build time) | Default `/api/v1`. Must be a **same-origin path**. A full URL or a protocol-relative `//host` is rejected at startup. |
| `API_PROXY_TARGET` | Vite dev and preview only | Where `/api` is proxied. Default `http://localhost:3000`. |
| `E2E_BASE_URL` | Playwright | Web origin under test. Default `http://localhost:5173`. |
| `E2E_OWNER_EMAIL` | Playwright | Owner email from the seed. |
| `E2E_OWNER_ACTIVATION_URL` | Playwright | The seed's owner invitation link, `http://localhost:5173/activate#token=...`. |
| `PLAYWRIGHT_CHROME_CHANNEL` | Playwright | Optional. Use an installed Chrome channel instead of the bundled browser. |

## Same-origin requirement

The session cookie `gb_session` is `httpOnly` and the CSRF cookie `gb_csrf` is readable. Both only work
when the web app and the API share an origin. In development and preview the Vite proxy provides that.
In production the web build and the API must be served under one host. The client refuses any other base
URL. The API client sends credentials with `same-origin` only.

## How auth state works

Code: `src/features/auth/`.

- **Phases:** `loading`, `signedOut` (with an optional notice), `pendingTotp`, `pendingEnrollment`,
  `authenticated`. `useAuth()` returns `{ state, actions }`.
- **Where state lives:** the current user is only in the TanStack Query cache under `["me"]`. The pending
  phase is only in React state. Nothing is written to `localStorage`, `sessionStorage`, IndexedDB or
  cookies by app code. ESLint enforces this for `apps/web/**` (tests are exempt).
- **Boot:** `GET /me` decides the first phase. A 401 `UNAUTHENTICATED` or `SESSION_EXPIRED` means signed
  out. A 401 `TOTP_REQUIRED` means a sign-in stopped at the second factor before a reload. The app calls
  `POST /auth/logout` and shows "Your sign-in was interrupted". A network failure or 5xx shows the error
  state with Retry, never the login page.
- **Sign-in:** the login response picks the phase: `AUTHENTICATED` (user written to the cache),
  `TOTP_REQUIRED` (verify page), `TOTP_ENROLLMENT_REQUIRED` (enrolment page). Verify and confirm then
  fetch `/me`.
- **Enrolment:** `POST /auth/totp/enroll/start` runs only from the "Set up authenticator app" click. The
  secret is kept in component state and the QR code is rendered locally with the `qrcode` package.
- **Expiry:** an unhandled 401 while signed in clears the query cache and shows the "expired" notice. A
  timer refetches `/me` at `sessionExpiresAt`.
- **Logout:** `POST /auth/logout` through the same-origin client (CSRF header from the current
  cookie). The query cache is cleared and the state becomes signed out after the first attempt,
  whatever the result.
  - A success or a 401 confirms sign-out and shows "You have been signed out."
  - A network error, a 15 s timeout or a 5xx is unconfirmed: the login page shows a prominent "Sign-out
    not confirmed" warning, because the server session may still be active.
  - Only one logout request is in flight at a time. While it is still waiting (including after the
    15 s timeout), the warning says the request is still being processed and offers no retry. If it
    later succeeds or returns 401, the warning clears. Once it has failed, "Retry sign out" sends a new
    request.
  - The UI never says the session ended on the server without that confirmation. App code never reads
    or changes the httpOnly session cookie and stores nothing in browser storage.
  - Known limitation: the user can sign in again while the warning is shown. That creates a new
    session; the old one may stay valid on the server until it expires.
- **Routing guards** (`src/app/guards.tsx`): each route lists the phases it allows. Others redirect to
  their own page. The intended in-app path travels in router state only.

## Navigation and access

- `src/app/shell/nav-config.ts` is the single list of nav items. Each item has a `requires` gate built
  with `permissionKey()` from `@ghar/contracts`. Routes are generated from the same list, so a hidden item
  and its screen share one gate.
- `visibleNav(user)` filters with `hasPermission` and `hasSensitive`, and drops empty groups. The owner
  sees everything because the contract helpers return true for `isOwner`.
- Client checks are cosmetic. The API enforces every permission. A 403 shows "You do not have permission
  for this action." and a 404 shows "Not found or no access."

## Tests

- **Unit and component tests:** `pnpm --filter @ghar/web test`. Specs live beside the code
  (`*.test.ts(x)`). MSW (`src/test/msw/`) is used only here. Fixtures satisfy the contract schemas, so
  the client's response validation runs for real.
- **E2E:** `pnpm --filter @ghar/web e2e`. Specs are in `e2e/`. The suite does not use MSW. It runs
  against the real API and a freshly migrated, seeded PostgreSQL database. The orchestrator starts the
  servers. Before running:
  1. Start PostgreSQL, then run the migrations and the seed (`pnpm --filter @ghar/api db:migrate:deploy`,
     `pnpm --filter @ghar/api db:seed`).
  2. Start the API (`pnpm --filter @ghar/api dev`).
  3. Start the web app (`pnpm --filter @ghar/web dev`, or `preview` after a build).
  4. Set `E2E_OWNER_EMAIL` and `E2E_OWNER_ACTIVATION_URL` from the seed output.
  The suite creates one employee per run (unique email) and changes the owner's password and second factor
  in that database. Run it only against a disposable database.
- Playwright runs with one worker, no retries and traces kept on failure. Its TOTP helper
  (`e2e/support/totp.ts`) implements RFC 6238 with `node:crypto`. It waits for a fresh time step before
  each code for the same user, because the API rejects reused codes.

## Layout

```
src/
  app/            router, guards, providers, app root, shell (nav, user menu, placeholder pages)
  components/     ui primitives (shadcn style), shared states (loading, error, 403, 404)
  features/       auth (provider, pages, messages), activation
  lib/api/        API client, CSRF, problem+json errors, auth endpoints, shared instance
  lib/            query client defaults, class-name helper
  test/           fixtures, MSW server and handlers, app render helper
e2e/              Playwright spec and TOTP helper
```

Feature code is colocated under `src/features/<module>/`. Shared UI goes in `src/components/`.
