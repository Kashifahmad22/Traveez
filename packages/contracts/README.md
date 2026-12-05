# @ghar/contracts

Shared Zod schemas, the canonical permission registry and API types used by **both** `apps/api` and `apps/web`. Owned by the orchestrator (D-004). Agents import from here and must not edit it; contract changes are proposed in their reports.

- `permissions.ts`: 17 modules × valid actions (86 `module.action` keys), scopes, 8 `sensitive.*` keys. A test keeps it identical to `docs/RBAC_PERMISSION_MATRIX.md`.
- `money.ts`: minor-unit **string** amounts, currencies and exponents, basis points, FX rates/snapshots. No `number` money.
- `common.ts`: ids, dates, pagination, sort/filter whitelists, success envelopes, RFC 9457 errors (fixed 404 copy).
- `access.ts`: grants, employee access configuration, departments, assignments, permission-change diff.
- `me.ts`: `GET /me` schema (strict, so credential fields are rejected) and usability helpers.
- `routes.ts`: route-inventory types for the unguarded-route test.

The frontend helpers (`hasPermission`, etc.) are for UI convenience only. The API enforces access independently.

```bash
pnpm --filter @ghar/contracts test
```
