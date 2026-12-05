# Open Questions

Status: v1.0 (6 Dec 2026). Answered by the owner on 6 Dec: business profile, domestic + international, PDF/WhatsApp workflow, admin-controlled isolation, sales cannot see costs, instalment payments, GST module scope. Those questions are removed.

**Nothing here blocks development.** Each item has a default that ships as an admin-configurable setting unless noted.

## A. Business owner (genuinely needed)
| # | Question | Why it matters | Default if unanswered |
|---|---|---|---|
| O-1 | Can you share 2–3 real quotation PDFs you sent recently (names can be blurred)? | Matches the PDF layout, wording, inclusions/exclusions and terms to how customers already see them | Generic branded layout |
| O-2 | Do customers see one all-inclusive price, or the price + GST shown separately? Per person or per package? | Quote and PDF presentation | All-inclusive package total, per-person shown if pax > 1 (setting) |
| O-3 | Default maximum discount for sales staff, and a minimum margin below which you want to approve every quote? | Approval workflow thresholds | 0% discount without approval; margin floor unset (only discount triggers approval) |
| O-4 | Typical instalment pattern (e.g. 30% advance, balance 15 days before travel)? Cancellation and refund policy text? | Default schedule and T&C | No default schedule; staff enter instalments manually |
| O-5 | Where do hotel and transport rates live today (Excel, PDFs, WhatsApp)? Can we get one sample of each? | Import format and seasonal-rate structure | Manual entry screens |
| O-6 | Do you quote international packages only in INR, or sometimes in USD/other currencies? | Quote-currency feature | INR only; foreign currency for supplier costs only |
| O-7 | Existing customer list or past bookings to import? Format? | Phase 2 import task | No import |
| O-8 | Brand assets: logo files, colours, contact block, standard T&C, bank details text | PDF and invoice templates | Placeholder until provided |
| O-9 | WhatsApp: which number will the business use, and is it a WhatsApp Business account? Open to registering it on the official Business Platform later? | Phase 5 Cloud API decision | Manual share only |
| O-10 | Should the owner approve hotel and transport rate changes made by managers, or are managers trusted? | `hotels.approve`/`transport.approve` workflow | No approval; full rate history kept |

## B. Chartered Accountant (blocks only the production-invoicing switch)
Full list with context: FINANCIAL_AND_GST_RULES.md §9. Summary:
1. GSTIN, state, registration type (regular / composition / unregistered).
2. Default supply model: 5% package (no ITC), 18% package (ITC), or pure-agent service fee, and whether it differs for domestic vs international.
3. Invoice wording and layout requirements (including the 5% scheme declaration).
4. Place of supply and GST for international packages consumed abroad; foreign-currency costs.
5. TCS on overseas packages: base (incl./excl. GST), timing on advances, PAN handling, return filing.
6. Receipt vouchers for advances/instalments: required? On what value?
7. Cancellations: GST on retained charges, credit notes, refunds.
8. Rounding policy; e-invoicing applicability.
9. Rate-change straddles (advance before a rate change, travel after).
10. Supplier ITC documentation needed from the system.
11. Bill of supply vs tax invoice if composition or under threshold.
12. Accounting software used (Tally / Zoho Books / other) for export format.
