# Product Requirements — Ghar Beyond ERP

Owner: Orchestrator. Status: **v1.0**, updated with the business owner's confirmed requirements (6 Dec 2026). Items marked *(confirmed)* came directly from the owner; everything else is a proposal.

## 1. Business profile *(confirmed)*
- Ghar Beyond, an Indian **sole proprietorship** travel agency.
- Sells **customised domestic and international packages**: hotels, transportation, sightseeing, activities, meals, other travel services.
- Today, quotations are prepared as **PDFs** (destination, days/nights, day-wise itinerary, hotels, transport, inclusions, exclusions, pricing, other info) and **shared on WhatsApp**.
- Payments are collected in **instalments** (advance, further instalments, balance).
- **One primary administrator** (the owner) controls the system and decides exactly what each employee can access.

## 2. Problem
Quotes are slow and manual, there is no single customer history, supplier rates live in scattered files, and the owner cannot safely give staff a system without exposing supplier costs, margins and each other's customers.

## 3. Goals
1. **Admin-controlled access:** employees get only what the admin grants. Hotel staff cannot see transport costs and vice versa; sales cannot see supplier costs or margins. All of this is enforced by the server. *(confirmed, highest priority)*
2. **Quote faster:** enquiry → branded PDF quotation shared on WhatsApp, with no copy-pasting between tools.
3. **One permanent customer record** across many enquiries, with a full Customer 360 timeline. *(confirmed)*
4. **Know the money:** cost, selling price, margin and instalment status per booking, visible to the owner and authorised accounts staff. *(confirmed)*
5. **Tax-correct documents:** GST/TCS from CA-approved, effective-dated rules; production invoicing switched on only after CA sign-off. *(confirmed)*
6. **Accountability:** audit trail for every permission, assignment, pricing and payment change. *(confirmed)*

## 4. Users
| Persona | Needs |
|---|---|
| Owner / Primary Admin | Full visibility; configure employees, departments, permissions, assignments, pricing policy, tax settings; approve exceptions; performance & profitability |
| Sales | Enquiries, customer requirements, itineraries, quotations at **selling price only**, discounts within their limit, WhatsApp sharing, follow-ups, quotation status *(confirmed)* |
| Hotel Management | Assigned hotels, room categories, meal plans, seasonal rates, contracts, availability *(confirmed)* |
| Transportation Management | Assigned transport vendors, vehicle types, per-day/km/transfer rates, extra charges, availability *(confirmed)* |
| Operations | Booking services, supplier confirmations, vouchers |
| Accounts | Payments, refunds, invoices, GST/TCS, supplier payments, financial reports (if granted) *(confirmed)* |

Departments are configurable; these are the seeded defaults *(confirmed)*.

## 5. Scope by module and phase (phases per DEVELOPMENT_ROADMAP)
| Module | Confirmed requirements | Phase |
|---|---|---|
| Employees, departments, permissions, assignments, audit, admin dashboard | Per-employee module × action × scope grants; 8 sensitive-field permissions; department isolation; assignment history; audit log | 1 |
| Customer CRM & Customer 360 | Permanent profile: personal/contact details, preferences, enquiries, follow-ups, assignments, quotations and revisions, bookings, payments, documents, communication history, internal notes; no duplicates | 2 |
| Enquiries & follow-ups | Multiple enquiries per customer; assignment history; follow-up tasks; private tasks | 2 |
| Hotel management | Hotel info, destinations, star category, room categories, meal plans, seasonal rates, supplier contacts, tax info, contract validity, availability; rate history | 3 |
| Transport management | Configurable vehicle types (car, SUV, tempo traveller, mini bus, bus…), seating, per-day/per-km/per-transfer pricing, vendor details, availability, extra charges; rate history | 3 |
| Other suppliers | Activities, DMCs, others; contacts; tax info | 3 |
| Itinerary builder | Destinations (multi), starting location, dates, days/nights, adults, children with ages, hotel category, room types, transport, activities, meal preferences; day-wise editing; add/remove days; alternatives; templates; versions; never auto-reserves suppliers | 4 |
| Quotation & PDF | Inclusions/exclusions; server-side pricing; preview; configurable approval for discounts and pricing exceptions; branded PDF (contents per §6); WhatsApp sharing; status tracking; immutable versions | 4 |
| WhatsApp | Share quotation/itinerary PDFs, booking confirmations, payment reminders, follow-ups. Official WhatsApp Business Platform only; message log with timestamps, recipients, delivery status where available | 4 (manual share) / 5 (API) |
| Bookings & operations | Booking from accepted version; per-service confirmation | 5 |
| Payments | Total, advance, multiple instalments, balance, due dates, reminders, receipts, status, refunds, adjustments, corrections with audit; configurable methods | 5 |
| GST & invoicing | Org settings (legal/trade name, GSTIN, address, state, contacts, prefixes, FY, tax config, bank, terms); CGST/SGST/IGST; place of supply; ITC considerations; TCS on overseas packages; receipts/advance receipts; credit notes; refunds; immutable snapshots | 5 |
| International | Foreign destinations, suppliers in any currency, FX rate + date stored, INR conversion, quote currency; historical rates never recalculated | 3–5 |
| Employee performance & reports | Enquiries assigned, follow-ups done, quotations generated/accepted, bookings, revenue, tasks, conversion; department reports; permission-respecting | 6 |
| BI, AI assistance, automation | — | 6 |

## 6. Quotation PDF contents *(confirmed)*
Ghar Beyond branding, customer information, destination, travel dates, days and nights, number of travellers, day-wise itinerary, hotel details, transportation details, inclusions, exclusions, terms and conditions, final package price, payment terms, contact details. **Never** supplier purchase prices or agency margins.

## 7. Non-functional requirements
- **Security:** backend-enforced authorization on every endpoint; deny by default; cross-employee isolation tests in CI; sessions + Argon2id + TOTP for admin/accounts; PII encryption; DPDP Act compliance.
- **Financial integrity:** integer money, basis-point rates, server-side calculation, immutable quotations, invoices and payments, historical rates and FX preserved, automated worked-example tests.
- **Performance:** list pages < 1 s at 50k customers; price preview < 500 ms.
- **Usability:** mobile-usable for sales; Indian formats; English first.
- **Simplicity:** modular monolith, no microservices; Redis only when justified.

## 8. Out of scope (unless the owner asks)
Live GDS/hotel inventory booking, B2B agent portal, customer self-service portal, payroll, full double-entry accounting (export to the CA's software instead), unofficial WhatsApp automation.

## 9. Success metrics
Time from enquiry to quotation sent; % enquiries with a scheduled follow-up; enquiry → booking conversion; outstanding balances past due; quote revisions per booking; zero authorization-test failures; invoice correction (credit note) rate.
