# RBAC Permission Matrix

Owner: Orchestrator. Status: **v1.0**. The model and enforcement rules are in `EMPLOYEE_ACCESS_AND_DATA_ISOLATION.md`. This file lists the permission keys and the **default templates** (presets the admin applies and then edits per employee). Templates are starting points, not rules. Permission keys are generated into `packages/contracts/src/permissions.ts` from this list.

## Keys
**Module actions** (`<module>.<action>`, each with scope own | assigned | department | all):

| Module | Valid actions |
|---|---|
| dashboard | view |
| crm | view, create, edit, delete, export |
| customers | view, create, edit, delete, export, assign |
| enquiries | view, create, edit, delete, export, assign |
| followups | view, create, edit, delete, assign |
| hotels | view, create, edit, delete, approve, export, assign |
| transport | view, create, edit, delete, approve, export, assign |
| suppliers | view, create, edit, delete, approve, export, assign |
| itineraries | view, create, edit, delete, export, assign |
| quotations | view, create, edit, delete, approve, export, assign |
| bookings | view, create, edit, delete, approve, export, assign |
| operations | view, create, edit, assign |
| finance | view, create, edit, approve, export |
| gst | view, edit, approve, export |
| employees | view, create, edit, delete, assign |
| reports | view, export |
| settings | view, edit |

`delete` = archive. Financial documents are never deletable regardless of grants.
`quotations.delete` applies only to never-sent DRAFT versions.

**Sensitive (boolean):** `sensitive.supplier_costs`, `sensitive.hotel_rates`, `sensitive.transport_costs`, `sensitive.margins`, `sensitive.profit`, `sensitive.financial_reports`, `sensitive.customer_payments`, `sensitive.supplier_payments`

**Per-employee limits:** `maxDiscountBps` (0 = no discount without approval).

The earlier key names `pricing.view_cost`, `customer.*`, `enquiry.*` (D-017 and v0.1 of this file) are **superseded** by D-023.

## Default templates
Legend: V view · C create · E edit · D delete · Ap approve · X export · As assign. The letter after the slash is the scope: o own, a assigned, d department, * all. A dash means no access.

| Module | Sales Executive | Sales Manager | Hotel Manager | Transport Manager | Operations | Accounts |
|---|---|---|---|---|---|---|
| dashboard | V/o | V/d | V/o | V/o | V/a | V/* |
| crm | V C E/a | V C E X/d | — | — | V/a | — |
| customers | V C E/a | V C E As X/d | — | — | V/a | V/* |
| enquiries | V C E/a | V C E As X/d | — | — | V/a | — |
| followups | V C E/o | V C E As/d | V C E/o | V C E/o | V C E/o | V C E/o |
| hotels | — | — | V C E As/a, D/a | — | V/* (no rates) | — |
| transport | — | — | — | V C E As/a, D/a | V/* (no rates) | — |
| suppliers | — | — | — | — | V/* | V/* |
| itineraries | V C E/a | V C E As/d | — | — | V/a | — |
| quotations | V C E/a | V C E Ap As X/d | — | — | V/a | V/* |
| bookings | V/a, C/o | V C As/d | V/a | V/a | V C E As/a | V Ap X/* |
| operations | — | V/d | V E/a | V E/a | V C E As/d | — |
| finance | — | — | — | — | — | V C E Ap X/* |
| gst | — | — | — | — | — | V X/* |
| employees | — | V/d (public profile) | — | — | — | — |
| reports | V/o | V X/d | V/o | V/o | V/o | V X/* |
| settings | — | — | — | — | — | — |
| **sensitive** | none | `margins`? (owner to decide) | `hotel_rates` | `transport_costs` | none | all eight |
| maxDiscount | 0–5% (owner sets) | 10%? | — | — | — | — |

The Owner/Admin has no template and holds everything implicitly. "Operations V/* (no rates)" means module view without the sensitive rate key: ops can see which hotel or vendor is booked and its contacts, but not rates.

Hotel/transport "assigned hotels / vendors" use `ResourceAssignment`; managers get `assigned` scope, so each sees only the hotels or vendors the admin assigned to them unless widened.

Bookings (D-078): the Sales Executive converts an accepted quotation into a booking (`bookings.create`, own; owner-approved). Status moves and operational edits need `bookings.edit` (Operations on assigned bookings and the owner by default). Operations sees a booking once it is assigned to them through a BOOKING assignment.

Customer payments (D-079): viewing payments, the collection summary and receipts needs `finance.view`; recording, confirming or failing a payment needs `finance.create`; refunds and reversals need `finance.approve`. Each also needs `sensitive.customer_payments` and record scope over the booking under that finance key (`all` for the Accounts template). Finance staff reach the booking without the enquiry. Sales, operations, hotel and transport templates have no finance key, so they see no payment data; booking and customer views carry none for anyone.

Follow-up tasks (D-081): `followups.view/create/edit/delete/assign` with record scope over the task's assignee and creator; assigning to someone else or reassigning needs `followups.assign`; private tasks only for creator, assignee and owner.

Payment reminder tasks (D-082): read and handled with `followups.*` like other tasks (assigned to the booking owner, else the organisation owner); they carry no amounts, so no `sensitive.*` key is involved. Reminder timing: `settings.view` / `settings.edit`.

CRM-6 (D-083): CSV exports need `customers.export` / `enquiries.export` and contain only rows inside both the caller's view scope and the export key's own scope (AC-22). The leaver handover needs `employees.edit` (`employees.view` for its preview) plus, for each record type moved, `customers.assign` / `enquiries.assign` / `followups.assign` at scope all. Assignment history follows the record's view key. Dashboard CRM counts follow `enquiries.view` scope and the caller's own tasks (AC-21).

Instalment schedules (D-080): viewing a booking's schedule and the due & overdue list needs `finance.view`; setting or revising a schedule needs `finance.edit`; both with `sensitive.customer_payments` and the booking in the key's record scope. No other role sees schedules or due dates.

## Test generation
`apps/api/test/authz/matrix.spec.ts` (scaffolded in ORC-003 (d), completed in ORC-004) loads the route inventory (route → required key) and the fixture employees from EMPLOYEE_ACCESS §11, and asserts allow or deny for every (fixture, route) pair. A route missing from the inventory fails the test.

Destinations (D-087): the managed list is maintained with `settings.view` / `settings.edit`; the destination picker used by enquiry and itinerary forms needs `enquiries.view` only.
