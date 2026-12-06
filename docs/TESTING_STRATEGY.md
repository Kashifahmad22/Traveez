# Testing Strategy

Owner: Orchestrator.

## Current coverage in CI (6 Dec 2026, `main` `65551e2`)

What actually runs today, in `.github/workflows/ci.yml` (run 47628237028):

| Job | Command | What it covers | Result on `main` |
| --- | --- | --- | --- |
| `check` | `pnpm check` | Prettier check, ESLint (incl. no floats in money code), typecheck, unit tests, build | money 68 tests at 100% statements/branches/functions/lines; contracts 67; API unit 83 |
| `database` | Prisma drift check, `pnpm --filter @ghar/api db:migrate:deploy` | All 6 migrations apply; schema matches migrations | clean |
| `database` | `pnpm test:db` | PostgreSQL integration tests (`apps/api/test/db`) and the authorization suite (`apps/api/test/authz`, 61 routes) | 166 passed, 19 to-do (deferred later-phase cases, not implemented) |
| `database` | `bash apps/api/test/authz/mutation-check.sh` | Each of 15 weakened controls (M1a–M13, incl. M9–M13 dashboard scope, owner-only activity and latest-invitation rules) must make the suites fail | 15 of 15 fail as required |

Notes on the plan below versus today:
- **Database:** integration tests use a PostgreSQL 16 service container in CI and a local PostgreSQL 16 elsewhere (D-041), not Testcontainers. Each test file rebuilds the schema by replaying the committed migrations.
- **Not present yet:** frontend component tests, MSW mocks, Playwright E2E and axe checks (no `apps/web` until FE-001); dependency audit in CI; the T1–T15 examples that need quotations, receipts or approvals (T5, T12–T15).
- The 100% branch-coverage gate is enforced for `packages/money`; the pricing engine has worked-example and property tests but no coverage gate yet.

## Planned strategy (target)

| Layer | Tool | What | Gate |
|---|---|---|---|
| Pure money/tax | Vitest + fast-check | Worked examples T1–T15 (FINANCIAL_AND_GST_RULES §7), property tests (lines sum to totals, CGST = SGST, rounding deterministic), rate-boundary tests, effective-date selection | 100% branch coverage on `pricing`, `tax`, `money` |
| Backend unit | Vitest | State machines (enquiry, quotation, booking), services with mocked repos | ≥ 80% on domain |
| Backend integration | Vitest + Testcontainers (Postgres 16) + Supertest | Repositories, migrations, transactions, idempotency, gapless invoice numbers under concurrency, audit rows written | All endpoints |
| Authorization | Supertest + Testcontainers, table-driven from route inventory × fixture employees | AC-01…AC-25 in EMPLOYEE_ACCESS_AND_DATA_ISOLATION §11: deny-by-default, cross-employee 404s, hotel vs transport isolation, filter cannot widen scope, view-model key scans (no cost/margin keys), PDF text scan, export scope, revocation mid-session, audit row per change, unguarded-route detector | **Blocking on every PR** |
| Contract | Zod schemas in `packages/contracts` | Controller output parses against schema; web MSW mocks generated from same schemas | Required |
| Frontend component | Vitest + Testing Library + MSW | Forms, tables, loading/empty/error/no-permission states | Per screen |
| E2E | Playwright (+ axe) | Critical journeys: admin grants access → employee sees only that; login+TOTP; enquiry→follow-up; itinerary→quotation→approval→PDF→WhatsApp share; booking→instalments→receipt→reversal; (P5) invoice | On main |
| Security | Dependency audit, eslint security rules, manual review of auth/RBAC PRs | Each release |

Rules:
- No money/tax PR merges without a worked-example test a non-engineer can read.
- Bugs get a failing test first.
- Seed data includes a realistic demo agency (Goa, Kerala, Kashmir, Thailand, Dubai packages; THB/AED rates) and the fixture employees O, S1, S2, H1, T1, A1, N.
- Payment and financial rows are append-only; tests assert that no UPDATE/DELETE paths exist for them.
- Agents must report the exact test commands run and the results; "tests pass" without output is not accepted.
