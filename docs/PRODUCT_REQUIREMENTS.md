# Product Requirements — Ghar Beyond ERP

Owner: Orchestrator. Status: v0.1 draft (pre-discovery with business owner). Open items: `docs/OPEN_QUESTIONS.md`.

## 1. Problem
Ghar Beyond is an Indian travel agency (brand line: "Jahan se safar shuru hota hai"). Today, leads, itineraries, quotes, supplier rates and payments are spread across WhatsApp, spreadsheets and memory. That makes quoting slow, margins invisible and follow-ups easy to drop, and leaves no record of customer history.

## 2. Goals (12 months)
1. **Quote faster:** enquiry → branded, costed quotation in < 15 minutes for a standard domestic package.
2. **Never lose a lead:** every enquiry has an owner, a status and a next follow-up date.
3. **Know the margin:** every quotation and booking shows cost, markup, taxes and gross margin before it is sent.
4. **Tax-correct documents:** GST/TCS computed from CA-approved, effective-dated rules.
5. **One customer record:** full history of interactions, quotes, revisions, bookings, payments and documents.
6. **Controlled access:** staff see and edit only what their role and assignment allow; finance data is restricted.

## 3. Users (personas)
| Persona | Needs |
|---|---|
| Owner / Admin | Pipeline, revenue, margin, team performance; configure markups, taxes, roles |
| Sales executive | Capture leads fast (often on phone), build itineraries, send quotes on WhatsApp, follow up |
| Operations executive | Confirm hotels/cabs, vouchers, driver/guest details, day-of-travel issues |
| Accounts | Invoices, receipts, supplier payments, GST/TCS exports for the CA |
| (Later) Customer | View/approve quote, pay online, download vouchers |

## 4. Scope by module (MVP = Phase 1 unless marked)
| # | Module | MVP scope | Later |
|---|---|---|---|
| 1 | Dashboard | My follow-ups today, open enquiries by stage, quotes sent/converted, bookings this month | BI, forecasting |
| 2 | Customer CRM | Customers, contacts/travellers, tags, source, timeline, documents | Segmentation, campaigns |
| 3 | Enquiries / Leads | Capture (manual + website form), pipeline stages, assignment, lost reasons | Lead scoring, auto-assignment |
| 4 | Follow-ups | Tasks with due date/time, reminders, outcome logging | WhatsApp auto-nudges |
| 5 | Itinerary builder | Destinations, dates, pax, day-wise plan, hotels + room category + meal plan, transport, activities, notes, versions, templates | Maps, AI drafting, image library |
| 6 | Hotels | Hotel master, room categories, seasonal rate cards, meal plans | Allotments, contracts |
| 7 | Transport | Vehicle types, route/day rates, suppliers | Driver app |
| 8 | Suppliers | Supplier master, contacts, tax profile (GSTIN), bank details (encrypted) | Supplier portal |
| 9 | Quotation & pricing | Costed quotation from itinerary, markup rules, discounts with approval, versions/compare, PDF, share link/WhatsApp | Multi-option quotes, dynamic packages |
| 10 | GST & finance | Tax rule engine, proforma/tax invoice, receipts, balance due, GST/TCS exports | Supplier bills, ledgers, Tally sync |
| 11 | Bookings & operations | Convert approved quote → booking; per-service confirmation status; vouchers; travel-day checklist | Ops calendar, live trip tracking |
| 12 | Employees | Employee profiles, departments, reporting lines, activation | Attendance, targets, incentives |
| 13 | RBAC | Roles × module × action × scope; field-level gating of cost/margin | Custom role builder UI |
| 14 | Performance analytics | Per-employee: leads, conversion, revenue, margin, response time | Leaderboards, incentives |
| 15 | BI | — | Destination/season/channel analysis |

## 5. Non-functional requirements
- **Financial accuracy:** integer paise, snapshotted rules, immutable issued documents, audit log (see FINANCIAL_AND_GST_RULES.md).
- **Security:** sessions + Argon2id, TOTP for admin/finance, record-level authorisation, PII encryption, DPDP Act 2023 compliance (consent, purpose limitation, erasure vs. tax retention).
- **Performance:** list pages < 1 s at 50k customers; quotation recompute < 500 ms.
- **Availability:** business hours critical; daily backups + point-in-time restore; data hosted in India.
- **Usability:** mobile-usable for sales staff; Indian number/date formats; English UI first (Hindi labels later).
- **Maintainability:** modular monolith, typed contracts shared front/back, automated tests on money paths.

## 6. Out of scope (for now)
Flight/hotel live inventory booking (GDS/API), B2B agent portal, customer mobile app, full double-entry accounting (export to the CA's software instead), payroll.

## 7. Success metrics
Quote turnaround time, % enquiries with a scheduled follow-up, enquiry→booking conversion, average gross margin %, number of quote revisions per booking, invoice error/credit-note rate.
