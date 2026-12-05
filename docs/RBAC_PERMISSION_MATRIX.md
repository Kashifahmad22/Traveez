# RBAC Permission Matrix

Owner: Orchestrator. Status: v0.1 — default roles to be confirmed with the owner.

## Model
`Permission = module.action` with `scope ∈ { own, assigned, team, all }`.
- **own**: records the user created/owns. **assigned**: records assigned to the user (enquiry owner, booking ops owner). **team**: records owned by users in the same department or below in the reporting line (D-008: team = reporting line, falling back to department). **all**: whole organisation.
- A user can hold multiple roles; the effective scope is the widest granted.
- The scope is resolved server-side; repositories always filter. Out-of-scope reads return **404**.
- **Field gates** (separate permissions): `pricing.view_cost` (supplier cost, margin, markup), `customer.view_sensitive` (PAN, passport), `finance.view_supplier_bank`.

## Permission keys (MVP)
`dashboard.view` · `customer.read|create|update|archive|export` · `enquiry.read|create|update|assign|close` · `followup.read|create|update` · `itinerary.read|create|update` · `quotation.read|create|update|send|approve|discount_above_limit` · `catalog.read|manage` (hotels, rates, transport, suppliers) · `booking.read|create|update|cancel` · `invoice.read|create|issue|cancel` · `payment.read|record|refund` · `finance.tax_rules_manage|tax_override|export` · `employee.read|manage` · `role.manage` · `report.performance|business` · `audit.read` · `settings.manage`

## Default roles
| Permission | Owner/Admin | Sales Manager | Sales Exec | Ops Exec | Accounts |
|---|---|---|---|---|---|
| dashboard.view | all | team | own | assigned | all |
| customer.read | all | team | assigned | assigned | all |
| customer.create/update | all | team | assigned | — | — |
| customer.export | all | — | — | — | all |
| enquiry.read/update | all | team | assigned | — | read all |
| enquiry.assign | all | team | — | — | — |
| followup.* | all | team | own | own | — |
| itinerary.* | all | team | assigned | read assigned | read all |
| quotation.create/update/send | all | team | assigned | — | — |
| quotation.approve / discount_above_limit | all | team | — | — | — |
| pricing.view_cost (field) | ✓ | ✓ | configurable* | — | ✓ |
| catalog.read | all | all | all | all | all |
| catalog.manage | all | — | — | all | — |
| booking.read | all | team | assigned | assigned | all |
| booking.update (ops status) | all | — | — | assigned | — |
| booking.cancel | all | team | — | — | — |
| invoice.create/issue/cancel | all | — | — | — | all |
| payment.record | all | — | — | — | all |
| payment.refund | all | — | — | — | all (2-person rule later) |
| finance.tax_rules_manage | ✓ | — | — | — | ✓ (with owner approval) |
| finance.export | ✓ | — | — | — | ✓ |
| employee.manage / role.manage | ✓ | — | — | — | — |
| report.performance | all | team | own | own | — |
| audit.read | ✓ | — | — | — | ✓ |

\*Owner decision: many agencies hide the true supplier cost from junior sales staff. See OPEN_QUESTIONS Q-RBAC-1.

## Enforcement tests
The Supertest suite is table-driven from this matrix. Every (role, endpoint) pair asserts allow/deny, and scope tests assert that a user cannot read another user's records.
