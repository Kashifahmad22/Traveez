# Financial & GST Rules — Ghar Beyond ERP

Owner: Orchestrator. Status: **DRAFT — must be validated by Ghar Beyond's Chartered Accountant before any invoice is issued from the system.**
Research date: 6 Dec 2026. Every rate below is stored as effective-dated data in a `TaxRule` table; **nothing here is a constant in code.**

> This document is engineering guidance, not tax advice. Rates and conditions change (two big changes happened in the last 15 months). The CA signs off on the seed data and on each `TaxRule` change.

---

## 1. Principles (non-negotiable)

1. **Money is integer paise** (`BigInt` in Postgres/Prisma, `bigint`/branded type in TS). Percentages are stored as basis points ×100 (e.g. 5% = `50000` "milli-bps"), or as `Decimal(9,6)`. No JS floats anywhere in money paths.
2. **Rates are data.** `TaxRule { code, taxType (GST|TCS), sac, rateBps, itcAllowed, valuationMethod, conditions JSON, effectiveFrom, effectiveTo, notificationRef, approvedBy, approvedAt }`.
3. **Snapshot on issue.** When a quotation version is sent or an invoice is issued, the exact rules, rates, costs and FX used are copied into it. Later rule changes never alter issued documents.
4. **Immutable documents.** Issued invoices/receipts are never edited — corrections go through credit/debit notes and new quotation revisions.
5. **The rule date is the *tax point* date**, not the travel date. GST time of supply / TCS receipt date drive which `TaxRule` applies. (Bookings that straddle a rate change need CA guidance — see §8.)
6. **Every calculation path has worked-example unit tests** (§7) that a CA can read.

---

## 2. Supply models the system must support

A quotation carries a `supplyModel`; the agency picks it per booking (default set per organisation, overridable with permission `finance.tax_override`).

| Model | When | Customer GST | Agency ITC | Notes |
|---|---|---|---|---|
| **A. Tour package — 5% scheme** | Agency sells a bundled package (hotel + transport ± activities) as principal | 5% on gross package value | **No ITC**, except ITC on tour-operator services bought from another tour operator | Most common for Indian holiday agencies. Supplier GST on hotels/cabs becomes a **cost**. CA to confirm invoice wording conditions (gross amount inclusive of accommodation & transport). |
| **B. Tour package — 18% scheme** | Same as A, agency opts for standard rate | 18% on package value | Full ITC on eligible inputs | Rarely cheaper for B2C; useful for B2B/corporate clients who claim ITC. |
| **C. Pure agent / service-fee** | Agency books hotel/cab/activity in the customer's name and passes cost at actual | 18% on **service fee only**; reimbursed costs excluded | ITC on own inputs | Requires pure-agent conditions (Rule 33) — costs must be billed separately and at actual. |
| **D. Air ticketing** | Agency books flights | 18% on service fee (invoice value), **or** Rule 32(3) deemed value: 5% of basic fare (domestic) / 10% (international) × 18% | — | "Basic fare" excludes airline taxes/fuel surcharge; must come from fare breakup. Option is an org-level election. |
| **E. Standalone services** | Hotel-only, cab-only, visa/passport assistance | Per component rule (see §3) | varies | Visa/passport facilitation fee 18%. |

Mixed quotations (package + flights + visa) produce **multiple invoice lines with different tax treatments**, possibly multiple invoices.

## 3. Reference rates (seed data, effective 22 Sep 2025 unless noted)

| Code | Supply | Rate | ITC | Source / note |
|---|---|---|---|---|
| `GST_TOUR_PKG_5` | Tour operator package | 5% | No (except tour-op services) | Retained after GST 2.0 |
| `GST_TOUR_PKG_18` | Tour operator package | 18% | Yes | Option |
| `GST_HOTEL_LE_7500` | Hotel room, tariff ≤ ₹7,500 / unit / day | 5% | No | GST 2.0 (was 12% with ITC) |
| `GST_HOTEL_GT_7500` | Hotel room, tariff > ₹7,500 / unit / day | 18% | Yes | |
| `GST_HOTEL_LE_1000` | Room ≤ ₹1,000/day | Nil | — | |
| `GST_CAB_5` / `GST_CAB_18` | Passenger transport / rent-a-cab with fuel | 5% (limited ITC) or 18% with ITC | | Supplier's election; we record what supplier charged |
| `GST_AGENT_FEE_18` | Agency service fee / commission | 18% | Yes | |
| `GST_AIR_RULE32_DOM` | Air ticket agent, domestic | 18% on 5% of basic fare | | Optional valuation |
| `GST_AIR_RULE32_INTL` | Air ticket agent, international | 18% on 10% of basic fare | | Optional valuation |
| `TCS_OVERSEAS_PKG` | Sale of overseas tour programme package | **2%, no threshold** | n/a | From **1 Apr 2026** under s.394, Income-tax Act 2025 (was 5% up to ₹10L / 20% above under s.206C(1G)) |

The hotel slab is decided on the **actual tariff charged per unit per day** (after discount), not the published rate — the rule engine needs `tariffPerUnitPerDay` on each hotel line, not just a total.

## 4. Place of supply & tax split

- Agency's registered state(s) come from `Organization.gstRegistrations[]` (multiple GSTINs possible).
- For each invoice line the engine resolves **place of supply** using the rule's `posMethod` (`RECIPIENT_LOCATION`, `PROPERTY_LOCATION`, `EVENT_LOCATION`, …). Intra-state → CGST + SGST (half each); inter-state → IGST.
- B2B customers with GSTIN: POS generally = recipient's state; capture GSTIN + state at quotation time.
- **Outbound (foreign) packages and foreign tourists** have special POS / export rules (e.g. services to a foreign tourist for a tour wholly outside India). **Flagged for CA** — engine supports `posMethod` + `zeroRated/exempt` flags but seed data waits for sign-off.

## 5. Pricing pipeline (what the backend computes; UI never computes)

For each quotation line, then aggregated:

1. **Net supplier cost** = rate-card price × quantity (rooms × nights, vehicles × days, pax × activities). Rate card is effective-dated and seasonal.
2. **Supplier-side tax** = GST the supplier will charge (from supplier's tax profile and the component rule).
3. **Landed cost** = net cost + *non-creditable* supplier tax (under Model A, all supplier GST is non-creditable; under B/C, creditable tax is tracked as ITC receivable, not cost).
4. **Markup** — % or fixed, configurable at org → destination → category → line level, lowest level wins. Produces **pre-tax selling price**.
5. **Discount** — line or quote level, with approval threshold (`quotation.discount_above_limit`).
6. **Customer-side GST** per supply model (§2), split CGST/SGST/IGST (§4).
7. **TCS** if overseas package and payer is a resident individual — shown separately, collected on receipt, **not revenue**.
8. **Gross margin** = pre-tax selling price − landed cost; margin % = margin / pre-tax selling price.
9. **Rounding**: tax computed per line in paise (half-up), summed per rate; optional invoice round-off line to nearest rupee (org setting). CA to confirm.

Two pricing entry modes: **cost-plus** (above) and **target price / "all-inclusive ₹X"** where the engine back-solves markup and reports resulting margin.

Multi-currency (outbound): supplier cost may be in USD/THB/AED etc. Store original currency + amount + FX rate + FX source/date; convert to INR at the quotation snapshot. Add a configurable FX buffer %.

## 6. Ledger-level records (Phase 2+, design now)

- Customer receivables: invoice → receipts (partial/advance) → balance; advances carry their own GST/TCS treatment.
- Supplier payables: supplier bills (with their GST), payments, ITC eligibility flag.
- Credit/debit notes for cancellations, with cancellation-fee taxation per CA guidance.
- Exports for the accountant: GSTR-1-ready CSV (B2B / B2C large / B2C small / HSN-SAC summary), TCS register, sales/purchase registers. **We do not replace Tally/accounting software in MVP**; we export to it.

## 7. Mandatory worked-example tests (seed for the test suite)

| # | Scenario | Expected |
|---|---|---|
| T1 | Domestic Goa package, Model A, cost ₹40,000 (hotel ₹6,000/night ×4 incl. 5% GST charged by hotel; cab), markup 15% | 5% GST on gross; supplier GST counted as cost; margin reported |
| T2 | Same, B2B customer with GSTIN in another state | IGST 5% instead of CGST 2.5% + SGST 2.5% |
| T3 | Hotel at ₹7,500/night vs ₹7,501/night (Model E) | 5% vs 18% slab boundary |
| T4 | Hotel published ₹8,000, sold at ₹7,000 after discount | 5% (actual tariff) |
| T5 | Thailand package ₹3,00,000 to resident individual, paid 30% advance then balance | TCS 2% on each receipt; no threshold logic |
| T6 | Same package, receipt dated 31 Mar 2026 vs 1 Apr 2026 | old vs new TCS rule picked by date |
| T7 | Domestic air ticket basic fare ₹4,000, Rule 32(3) | GST ₹36 |
| T8 | Pure-agent hotel booking ₹20,000 + service fee ₹1,500 | GST 18% only on ₹1,500 |
| T9 | "All-inclusive ₹50,000" target price, Model A | back-solved markup; GST = 50,000 × 5/105 |
| T10 | Rounding: 3 lines with fractional paise | deterministic half-up; totals reconcile |

## 8. Open questions for the CA (blocking for invoicing, not for CRM/itinerary work)

1. Which GSTIN(s)/state does Ghar Beyond hold? Regular or composition scheme? Turnover band?
2. Default supply model: 5% package without ITC, 18% with ITC, or pure-agent service fee? Different for B2B?
3. Exact invoice wording required for the 5% tour-operator rate.
4. Treatment of outbound packages (POS, IGST, export of service?) and of foreign-tourist inbound tours.
5. TCS: base (with or without GST?), PAN handling, timing on advances, quarterly TCS return process.
6. Cancellation charges and refunds — GST on retained amount, credit-note practice.
7. Rounding/round-off policy; e-invoicing applicability (turnover threshold).
8. Rate-change straddle (advance received before a rate change, service after).
