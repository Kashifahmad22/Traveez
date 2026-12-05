# Testing Strategy

Owner: Orchestrator.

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
