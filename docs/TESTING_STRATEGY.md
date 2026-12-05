# Testing Strategy

Owner: Orchestrator.

| Layer | Tool | What | Gate |
|---|---|---|---|
| Pure money/tax | Vitest + fast-check | Worked examples T1–T10 (FINANCIAL_AND_GST_RULES §7), property tests (lines sum to totals, CGST = SGST, rounding deterministic), rate-boundary tests, effective-date selection | 100% branch coverage on `pricing`, `tax`, `money` |
| Backend unit | Vitest | State machines (enquiry, quotation, booking), services with mocked repos | ≥ 80% on domain |
| Backend integration | Vitest + Testcontainers (Postgres 16) + Supertest | Repositories, migrations, transactions, idempotency, gapless invoice numbers under concurrency, audit rows written | All endpoints |
| Authorization | Supertest, table-driven from RBAC_PERMISSION_MATRIX | Every role × endpoint allow/deny; scope isolation (user A cannot see B); field omission of cost/margin | Required |
| Contract | Zod schemas in `packages/contracts` | Controller output parses against schema; web MSW mocks generated from same schemas | Required |
| Frontend component | Vitest + Testing Library + MSW | Forms, tables, loading/empty/error/no-permission states | Per screen |
| E2E | Playwright (+ axe) | 6–8 critical journeys: login+TOTP, enquiry→follow-up, build itinerary, quote→approve→send, (P2) booking→invoice→receipt | On main |
| Security | Dependency audit, eslint security rules, manual review of auth/RBAC PRs | Each release |

Rules:
- No money/tax PR merges without a worked-example test a non-engineer can read.
- Bugs get a failing test first.
- Seed data includes a realistic demo agency (Goa, Kerala, Kashmir, Thailand packages) for E2E and demos.
- Agents must report the exact test commands run and the results; "tests pass" without output is not accepted.
