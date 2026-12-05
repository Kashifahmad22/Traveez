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
| D-008 | 2026-12-06 | RBAC scope = own/assigned/team/all; team = reporting line (fallback department) | Matches agency hierarchy; needs owner confirmation | **Superseded by D-020** |
| D-009 | 2026-12-06 | Tax rates & TCS are effective-dated data with CA approval fields | GST 2.0 (Sep 2025) and TCS 2% (Apr 2026) show rates change often | Accepted |
| D-010 | 2026-12-06 | Issued quotations/invoices are immutable; revisions & credit notes only | Audit and GST compliance | Accepted |
| D-011 | 2026-12-06 | MVP exports to the accountant's software instead of building full double-entry accounting | Scope control | Proposed |
| D-012 | 2026-12-06 | Keep `organizationId` on all tables (multi-tenant-ready) | Cheap now; enables SaaS later if the owner wants to resell | Accepted |
| D-013 | 2026-12-06 | Subagents (frontend/backend) run on Haiku; money, tax, auth and cross-module design stay with the orchestrator or get orchestrator review | Claude Pro usage budget vs. correctness risk | Accepted |
| D-014 | 2026-12-06 | Hosting in an Indian cloud region | DPDP and latency | Accepted |
| D-015 | 2026-12-06 | Page+total pagination for lists, cursor for feeds (timeline/audit) | Resolves BE (cursor) vs FE (needs totals) conflict | Accepted |
| D-016 | 2026-12-06 | Shared money formatter/rounding lives in `packages/money` | Used by web, API and PDF templates | Accepted |
| D-017 | 2026-12-06 | Single cost/margin field gate `pricing.view_cost` (FE's `itinerary.cost.read` rejected) | One permission across itinerary, quotation, booking | **Superseded by D-023** |
| D-018 | 2026-12-06 | Quotations show GST as an estimate from "pending CA" rules; production invoicing waits for CA sign-off (now Phase 5, gated by `productionInvoicingEnabled`) | Keeps CA questions off the critical path | Accepted (amended) |
| D-019 | 2026-12-06 | No separate Lead entity: a lead is an Enquiry in NEW/CONTACTED; Customer has lifecycle PROSPECT/ACTIVE/INACTIVE | Owner requires one permanent customer across many enquiries; avoids a conversion step that duplicates data | Accepted |
| D-020 | 2026-12-06 | Authorization = deny-by-default **per-employee** grants (module × action × scope own/assigned/department/all) + 8 sensitive boolean keys + max discount; templates are copied presets, not inherited at runtime | Owner requirement: the admin configures each employee individually; same-department employees may differ | Accepted |
| D-021 | 2026-12-06 | Quotation version lifecycle: DRAFT → finalize → (PENDING_APPROVAL →) APPROVED → SENT → ACCEPTED/DECLINED/EXPIRED; SUPERSEDED on newer send; internal approval ≠ customer acceptance | Resolves the ambiguous "APPROVED" of v0.1; configurable approval workflow | Accepted |
| D-022 | 2026-12-06 | Money = integer minor units (paise for INR, ISO-4217 exponent for foreign); **all rates in integer basis points**; FX = Decimal(18,8) strings in API | Resolves the "milli-bps" inconsistency in FINANCIAL v0.1 | Accepted |
| D-023 | 2026-12-06 | Permission keys `<module>.<action>` over 17 owner-listed modules and 7 actions; sensitive keys `sensitive.{supplier_costs,hotel_rates,transport_costs,margins,profit,financial_reports,customer_payments,supplier_payments}` | Matches the owner's permission list exactly | Accepted |
| D-024 | 2026-12-06 | Multiple itineraries per enquiry (= alternatives, Option A/B); one Quotation per itinerary, with versions | Owner confirmed alternatives | Accepted |
| D-025 | 2026-12-06 | Itinerary holds no prices; pricing and tax are separate pure server modules | Owner: keep tax separate from itinerary builder | Accepted |
| D-026 | 2026-12-06 | Field-level security through per-audience serializers (customer / sales / costing); restricted fields absent, not null; contract tests scan for forbidden keys | Owner: separate response models; no frontend hiding | Accepted |
| D-027 | 2026-12-06 | Supplier-category isolation: HOTEL suppliers live under `hotels`, TRANSPORT under `transport`, others under `suppliers`; enforced in repository queries | Owner's hotel-manager vs transport-manager example | Accepted |
| D-028 | 2026-12-06 | Sales selects hotels/vehicles via a cost-free catalog **selection projection** gated by itinerary permissions | Sales must build itineraries without hotel/transport module or cost access | Accepted |
| D-029 | 2026-12-06 | Payments are append-only rows; corrections by reversal + re-entry; refunds and adjustments need approval; booking payment status derived | Owner: never silently overwrite payments; audit trail | Accepted |
| D-030 | 2026-12-06 | WhatsApp via `MessagingProvider`: manual click-to-chat share (Phase 4) then official Business Platform (Phase 5+); MessageLog with status events | Owner: official API only, record delivery status where available | Accepted |
| D-031 | 2026-12-06 | One `isOwner` primary admin with implicit full access, non-removable; delegated admins cannot exceed their own grants or touch the owner | Owner: one primary administrator controls the ERP | Accepted |
| D-032 | 2026-12-06 | Phase order per owner directive: Foundation → CRM → Suppliers → Quotation engine → Booking & finance → Analytics | Owner priority | Accepted |
| D-033 | 2026-12-06 | Money amounts are serialized as **integer strings** in JSON (minor units); rates stay integer bps numbers; FX as decimal strings. Supersedes the "JSON numbers" wording of API_CONTRACTS v1.0 (D-022 storage rules unchanged) | Owner directive; removes JS precision limits and makes float maths a type error | Accepted |
| D-034 | 2026-12-06 | `@ghar/contracts` is an ESM package built with tsc; the NestJS API (CommonJS) consumes it through Node's `require(esm)` (Node ≥ 22.12, already the engine floor). Verified by `tooling/consumer-api-cjs` and `tooling/consumer-web-esm` | One build, no dual-package hazard | Accepted |
| D-035 | 2026-12-06 | Task renumbering per owner directive: ORC-003 = API skeleton + identity schema + authentication + access core; ORC-004 = authorization security test suite; `@ghar/money` arithmetic moved to ORC-005 (needed before Phase 4 pricing) | Owner's branch plan | Accepted |
| D-036 | 2026-12-06 | GitHub `Kashifahmad22/Traveez` is the source of truth: task branches `feature/<id>-<slug>`, PR into `main` with green CI, no force-push, no history rewrite, no ZIP deliveries | Owner directive | Accepted |
| D-037 | 2026-12-06 | TOTP (RFC 6238, SHA-1, 6 digits, 30 s, ±1 step, replay-protected via last-used step) implemented on `node:crypto`, verified against RFC test vectors; no third-party OTP library in the auth path | Small, auditable, zero supply-chain surface | Accepted |
| D-038 | 2026-12-06 | Login throttling: 5 failures/email and 30/IP per 15-min window; in-memory store behind a `ThrottleStore` interface for the single-instance MVP. A Postgres store is required before running more than one API instance | Simplicity now, clear upgrade path | Accepted |
| D-039 | 2026-12-06 | Sessions: opaque 256-bit random token in an httpOnly, Secure, SameSite=Lax cookie; only its SHA-256 stored. CSRF: signed double-submit token bound to the session hash, required on all unsafe methods | OWASP session and CSRF guidance; no credentials in JS-readable storage | Accepted |
| D-040 | 2026-12-06 | API hardening baseline: helmet headers, no `x-powered-by`, 100 kB JSON body limit, oversized/malformed bodies → 400 problem; `@All/@Head/@Options` routes are rejected at boot so nothing escapes the route inventory | Review findings on BE-001 | Accepted |
