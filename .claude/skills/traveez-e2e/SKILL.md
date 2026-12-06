---
name: traveez-e2e
description: Use when writing, fixing or reviewing Playwright end-to-end tests in apps/web/e2e for Ghar Beyond ERP (Traveez) - real API + PostgreSQL journeys for sign-in, sessions, permissions and admin workflows.
---

# Traveez E2E (Playwright)

Project skill. Extends the existing setup; never replace it.

## Ground rules
- E2E runs against the **real API and PostgreSQL**, started by `scripts/e2e-real-backend.sh` (CI job `e2e`). Never use MSW, route mocks or `page.route` stubs in `apps/web/e2e`. MSW is for component tests only.
- One worker, serial. `auth.spec.ts` activates the seeded owner (the activation link works once). From FE-002 (PR #7) the config has an `auth` project and an `admin` project that depends on it; new journeys join one of them or add a project with an explicit `dependencies` entry.
- Reuse the helpers in `e2e/support/` instead of re-writing them: `totp.ts` (`currentTotp`, `nextFreshTotp`; codes are single-use, so carry `lastUsedStep`) and, from FE-002, `session.ts` (`signIn`, `signInWithTotp`, `signInAndEnroll`, `activate`, `signOut`, `api`, `expectBrowserStorageEmpty`).
- `api(page, …)` calls go through the web origin with the page's session cookie and CSRF header. Use them for setup or to prove an API refusal, never to bypass a UI step that the scenario is about.
- Never log or print activation links, passwords or TOTP secrets. Credentials are generated per run (`randomBytes`). From FE-002 the owner hand-over file `e2e/.state/` is git-ignored and deleted by the runner.

## Writing scenarios
- Test user-visible outcomes: headings, nav links, exact copy ("You do not have permission for this action.", "Not found or no access."), and what the API returns.
- Locate by role and accessible name (`getByRole("button", { name: "Save access" })`, `getByLabel(...)`). Use `{ level: 1 }` for page titles: the sidebar also has headings. Assert exact lists with `toHaveText([...])` rather than counts.
- After an action that changes data, wait for the confirmation the UI shows ("Access saved.") before asserting server state.
- Permission scenarios prove both sides: the UI hides or refuses, AND the API answers 403/404. Second factor is required only for the owner, sensitive keys or `employees.edit` (`requiresSecondFactor` in `apps/api/src/access/principal.service.ts`); check the real rule before assuming a sign-in path.
- Reloading the page is how a scenario proves that `/me` was fetched again.
- Scenarios that used a session check that browser storage is empty (`expectBrowserStorageEmpty`).

## Running
- CI is authoritative (`gh api repos/Kashifahmad22/Traveez/actions/...`). Locally: `DATABASE_URL=<empty disposable db> bash scripts/e2e-real-backend.sh` (destructive). Optional `PLAYWRIGHT_CHROME_CHANNEL=chrome` to use an installed Chrome.
- On failure, read the job log (`Error:` block and the call log) before changing anything; fix the test only when the app behaves as specified, otherwise fix the app.
- Never claim an E2E passed unless the run was seen.
