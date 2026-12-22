# Financial & GST Rules — Ghar Beyond ERP

Owner: Orchestrator. Status: **DRAFT — must be validated by Ghar Beyond's Chartered Accountant before any invoice is issued from the system.**
Research date: 6 Dec 2026. Every rate below is stored as effective-dated data in a `TaxRule` table; **nothing here is a constant in code.**

> This document is engineering guidance, not tax advice. Rates and conditions change (two big changes happened in the last 15 months). The CA signs off on the seed data and on each `TaxRule` change.

---

## 1. Principles (non-negotiable)

1. **Money is integer minor units**: paise for INR (`BigInt` in Postgres/Prisma, branded `bigint` type in TS); foreign amounts in their own minor units plus a currency code. **All rates are integer basis points** (1% = 100, 5% = 500, 18% = 1800, 2% TCS = 200). FX rates are `Decimal(18,8)`. No JS floats anywhere in money paths (D-022).
1a. **Separation (D-025):** the itinerary builder holds no prices or tax logic. `pricing` (cost → markup → sell) and `tax` (GST/TCS from TaxRule data) are pure server-side modules. The frontend displays numbers the API returns and never computes totals.
1b. **Sole proprietorship does not decide GST treatment.** Treatment depends on registration type, the nature of each supply, place of supply and the provisions in force. All of these are configuration (`GstRegistration`, `TaxSetting`, `TaxRule`), not code.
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

### 5a. Multi-currency (international packages)
- Supplier cost lines keep **original currency + original amount (minor units)**. On pricing, each is converted with the `ExchangeRate` chosen for the quotation (latest manual or provider rate as of quote date, plus the org `fxBufferBps`). The line stores `fxRate`, `fxRateDate`, `fxSource` and the **converted INR cost in paise** (half-up at conversion).
- `QuotationVersion.fxSnapshot` stores every rate used. **Old versions are never re-priced at today's rate.** A revision creates a new version, which may use a fresh rate; the sales user chooses "keep previous rates" or "refresh rates" (refresh is visible in the diff).
- **Quote currency** is INR by default. If the org allows a foreign quote currency, the selling price is computed in INR first and then presented in the quote currency at a stored presentation rate. Invoices and GST are always in INR.
- Exchange gain/loss between quote and supplier payment is reported (Phase 6), not hidden in margin.

### 5b. Discounts, overrides and approvals
- Discount is entered by sales as an amount or %. The server checks `discountBps ≤ employee.maxDiscountBps` and `resulting marginBps ≥ org.marginFloorBps`. If either fails, the version goes to `PENDING_APPROVAL` with reason codes. The margin floor itself is not revealed to users without `sensitive.margins`.
- Manual price overrides on a line (`isPriceOverride`) always require a reason and trigger approval (`PRICE_OVERRIDE`).
- Approvers need `quotations.approve` within scope. `forbidSelfApproval` is on by default. The finaliser of a version cannot approve it while it is on; the organisation owner is exempt (D-088).

## 6. Payments, instalments, refunds (confirmed requirement)

- A booking has a **total** (from the accepted quotation version) and an **instalment schedule** with any number of instalments (advance, 2nd, …, balance), each with a due date. The schedule must sum to the total. Changing it creates a new schedule revision (audited).
- **Every payment is its own row** (receipt number, amount, method, reference, date, recorded by). Rows are never edited or deleted.
- **Correction:** the original stays; a `REVERSAL` row cancels it, a new `RECEIPT` records the right values, and a reason is mandatory. Both are audited and both are visible in history.
- **Refund:** `RefundRequest` (amount, cancellation charge, reason) → approval (`finance.approve`) → `OUT_REFUND` payment → credit note where an invoice exists.
- **Adjustment:** write-off, rounding or goodwill entries are signed, need approval, and are audited.
- **Derived status:** `received = receipts − reversals − refunds`; `outstanding = total + adjustments − received` → UNPAID / PARTIALLY_PAID / PAID / OVERPAID / (PARTIALLY_)REFUNDED. Worked example: ₹60,000 total, ₹20,000 advance → received ₹20,000, outstanding ₹40,000, PARTIALLY_PAID.
- **Reminders:** an outbox job creates PAYMENT_REMINDER tasks and (optionally) WhatsApp/email messages before and after due dates. Offsets are configured in Settings.
- **Visibility:** amounts, receipts and modes need `sensitive.customer_payments`. Other users with booking access see only the payment status.
- **TCS on overseas packages** is computed per receipt (rule effective on the receipt date) and shown separately from the package price.
- **Advances and GST:** whether a receipt voucher with GST is required at the time of an advance depends on the supply model. The engine supports issuing a `ReceiptVoucher`, and the CA decides (§9 Q9).

## 7. Ledger-level records (Phase 5)

- Customer receivables: invoice → receipts → balance.
- Supplier payables: supplier bills (with their GST), supplier payments (append-only, reversal rule), ITC eligibility flag.
- Credit/debit notes for cancellations and refunds, with cancellation-fee taxation per CA guidance.
- Exports for the accountant: GSTR-1-ready CSV (B2B / B2C large / B2C small / HSN-SAC summary), TCS register, sales/purchase registers, receipts register. **We do not replace the CA's accounting software**; we export to it (D-011).

## 7a. Organisation financial settings (admin-configured)
Legal business name, trade name, GSTIN(s) with state and registration type, registered address, contact details, invoice/receipt/credit-note prefixes per document type, financial year (Apr–Mar), bank details printed on invoices, invoice terms, default supply model, air valuation election, TCS on/off, rounding mode, quote tax presentation (inclusive total vs separate GST line), margin floor, FX buffer.

## 7b. Mandatory worked-example tests (seed for the test suite)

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
| T11 | Thailand hotel THB 3,500/night × 4, rate 2.45 INR/THB on 1 Dec, buffer 150 bps; re-open on 20 Dec at 2.60 | v1 keeps 2.45; v2 "refresh rates" uses 2.60; v1 totals unchanged |
| T12 | Booking ₹60,000; receipts ₹20,000 then ₹25,000; wrong ₹25,000 reversed and re-entered as ₹15,000 | outstanding ₹25,000, PARTIALLY_PAID, 4 payment rows |
| T13 | Cancellation: ₹45,000 received, cancellation charge ₹10,000 | refund ₹35,000, REFUNDED-partial status, credit note per CA rule |
| T14 | Sales discount 6% with max 5% | PENDING_APPROVAL, reason DISCOUNT_ABOVE_LIMIT |
| T15 | Discount within limit but margin below floor | PENDING_APPROVAL, reason BELOW_MARGIN_FLOOR; sales response has no margin value |

## 8. Production invoicing gate
`TaxSetting.productionInvoicingEnabled` stays **false** until (a) every TaxRule used is `APPROVED` with the CA's name and date, (b) the invoice/receipt-voucher/credit-note PDF formats are signed off, and (c) tests T1–T15 pass against the approved rules. Until then quotations show GST **estimates** labelled as such, and invoice PDFs carry a "DRAFT – NOT A TAX INVOICE" watermark. Only the owner can flip the flag, and the change is audited.

## 9. Open questions for the CA (blocking production invoicing only, not development)

1. Which GSTIN(s)/state does Ghar Beyond hold? Regular or composition scheme? Turnover band?
2. Default supply model: 5% package without ITC, 18% with ITC, or pure-agent service fee? Different for B2B?
3. Exact invoice wording required for the 5% tour-operator rate.
4. Treatment of outbound packages (POS, IGST, export of service?) and of foreign-tourist inbound tours.
5. TCS: base (with or without GST?), PAN handling, timing on advances, quarterly TCS return process.
6. Cancellation charges and refunds — GST on retained amount, credit-note practice.
7. Rounding/round-off policy; e-invoicing applicability (turnover threshold).
8. Rate-change straddle (advance received before a rate change, service after).
9. Advances: must a receipt voucher with GST be issued at the time of each advance/instalment? On what value?
10. International packages: GST place of supply and rate when the package is consumed abroad by an Indian resident; treatment of foreign-currency supplier costs; whether a foreign-currency quote is acceptable.
11. If the registration is composition or the turnover is below threshold: bill of supply vs tax invoice, and what the quotation should show.
12. Supplier GST: which supplier invoices (hotels, transporters, DMCs) are eligible for ITC under the chosen model, and what documentation the CA needs from the system.
13. Required invoice fields and layout (sole proprietor name vs trade name, SAC per line, declaration text for the 5% scheme).

## 10. Implementation status (ORC-005, D-054)

- Engine and data model implement §1, §2, §3 (as PENDING_CA seeds), §4, §5 (steps 1–6, 8, 9 and the target-price mode) and §5a. Quotation persistence (§5b approvals) and §6 receipts/TCS amounts are later phases.
- Every seeded TaxRule is **PENDING_CA**. Previews using them are flagged `estimate: true`. No API or seed can approve a rule except the owner recording the CA's approval; the system does not verify CA credentials.
- `productionInvoicingEnabled` is blocked by a database trigger until a reviewed migration removes it after CA sign-off.

### Decisions still requiring the CA (engineering choices made provisionally)
1. Every seeded rule (codes, SAC, rates, supply models, categories, valuation, place-of-supply method, ITC policy) — §9 Q2, Q3, Q12.
2. Rounding: half away from zero, per line and per component, CGST and SGST rounded separately (a CGST+SGST total can differ from IGST by 1 paisa); invoice round-off is `NONE` only — §9 Q7.
3. Place of supply when the customer state is unknown (engine defaults to the agency state and warns), hotel accommodation by property location, outbound and foreign-tourist packages (not seeded) — §9 Q4, Q10.
4. Hotel slab ITC: the hotel slab rules are seeded with ITC `NONE` for every slab (the >₹7,500 slab may allow ITC) — §9 Q12.
5. Air ticketing: only the domestic Rule 32(3) deemed value is seeded; international fares and the service-fee election need data from the CA — §2 D.
6. Standalone activities and other services: no customer rule seeded (previews fail with `tax_rule_missing` until one is approved).
7. TCS: base (with or without GST), timing on advances and the pre-1-April-2026 thresholds; only the 2% s.394 rule is seeded and quotations show it as a notice only — §9 Q5, Q8.
8. Default supply model: none is set; the organisation must choose (with the CA) — §9 Q2.
9. Markup on landed cost including non-creditable supplier tax, and treatment of supplier tax under each model — §9 Q12.
10. ITC on supplier tax: the engine never treats credit as confirmed. The supplier-state condition is judged on the supplier's verified GST registration state, never the property location; until supplier registrations exist (Phase 3) it is always `SUPPLIER_STATE_UNVERIFIED` (D-056). Possible credit is UNCONFIRMED and kept in landed cost (conservative); the CA must confirm eligibility conditions per supplier and model, and Phase 5 supplier bills will record actual credit — §9 Q12.
11. GST registrations: which GSTIN applies for a given quote date, and whether a non-default registration should ever price a supply (today only the default whose period covers the date does) — §9 Q1.
12. Target pricing uses one uniform markup ratio across lines and never exceeds the requested total; an exact hit is not guaranteed. Whether the agency wants a different allocation (e.g. by category) is a business decision, not a tax one.
