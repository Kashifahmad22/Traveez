## Task
ID: <!-- e.g. BE-004 --> · Agent: <!-- orchestrator / backend-engineer / frontend-engineer -->

## Summary

## Checklist
- [ ] Every new/changed route has `@Requires(...)` or `@Public()` and is in the route inventory
- [ ] Scoped repository used; out-of-scope records return 404
- [ ] No supplier cost / rate / margin / payment amount returned without the matching `sensitive.*` key
- [ ] No money computed in the frontend; no floats in money paths
- [ ] Financial rows are append-only (no update/delete paths)
- [ ] Contract changes made in `packages/contracts` by the orchestrator
- [ ] Tests added; exact commands and output pasted below
- [ ] Docs updated (which files?)

## Test output
