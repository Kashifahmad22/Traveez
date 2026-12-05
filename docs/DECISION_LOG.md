# Decision Log

Format: ID · Date · Decision · Why · Status. Superseded decisions stay with a pointer.

| ID | Date | Decision | Why | Status |
|---|---|---|---|---|
| D-001 | 2026-12-06 | Modular monolith (NestJS API + React SPA + Postgres) | Small team, one agency, transactional consistency across quote→invoice | Accepted |
| D-002 | 2026-12-06 | pnpm + Turborepo monorepo with `packages/contracts` | Shared Zod types between web and API; one PR per feature | Accepted |
| D-003 | 2026-12-06 | NestJS over Express | Built-in modules/DI/guards suit RBAC + many domain modules; more structure for agent-written code | Accepted |
| D-004 | 2026-12-06 | Orchestrator owns `packages/contracts`; backend proposes, frontend consumes | Prevents both agents inventing incompatible shapes | Accepted |
| D-005 | 2026-12-06 | Money as integer paise (BigInt); rates in basis points/Decimal; no floats | Financial accuracy | Accepted |
| D-006 | 2026-12-06 | Server-side sessions in httpOnly cookies, not JWT | Internal app, instant revocation, simpler and safer | Accepted |
| D-007 | 2026-12-06 | Postgres outbox + in-process worker for MVP; Redis/BullMQ deferred | Avoid infra until volume needs it | Accepted |
| D-008 | 2026-12-06 | RBAC scope = own/assigned/team/all; team = reporting line (fallback department) | Matches agency hierarchy; needs owner confirmation | Proposed |
| D-009 | 2026-12-06 | Tax rates & TCS are effective-dated data with CA approval fields | GST 2.0 (Sep 2025) and TCS 2% (Apr 2026) show rates change often | Accepted |
| D-010 | 2026-12-06 | Issued quotations/invoices are immutable; revisions & credit notes only | Audit and GST compliance | Accepted |
| D-011 | 2026-12-06 | MVP exports to the accountant's software instead of building full double-entry accounting | Scope control | Proposed |
| D-012 | 2026-12-06 | Keep `organizationId` on all tables (multi-tenant-ready) | Cheap now; enables SaaS later if the owner wants to resell | Accepted |
| D-013 | 2026-12-06 | Subagents (frontend/backend) run on Haiku; money, tax, auth and cross-module design stay with the orchestrator or get orchestrator review | Claude Pro usage budget vs. correctness risk | Accepted |
| D-014 | 2026-12-06 | Hosting in an Indian cloud region | DPDP and latency | Proposed |
| D-015 | 2026-12-06 | Page+total pagination for lists, cursor for feeds (timeline/audit) | Resolves BE (cursor) vs FE (needs totals) conflict | Accepted |
| D-016 | 2026-12-06 | Shared money formatter/rounding lives in `packages/money` | Used by web, API and PDF templates | Accepted |
| D-017 | 2026-12-06 | Single cost/margin field gate `pricing.view_cost` (FE's `itinerary.cost.read` rejected) | One permission across itinerary, quotation, booking | Accepted |
| D-018 | 2026-12-06 | Phase 1 shows GST as an estimate from "pending CA" seed rules; tax invoices wait for CA sign-off in Phase 2 | Keeps CA questions off the critical path | Accepted |
