# Ghar Beyond ERP (Traveez)

A business management platform for **Ghar Beyond**, an Indian travel agency that designs customised domestic and international holiday packages.

It is designed to cover the full customer journey (enquiry → itinerary → quotation PDF on WhatsApp → booking → instalment payments → GST invoicing) with **admin-controlled, backend-enforced employee access**. For example, sales staff never see supplier costs, and hotel and transport teams are isolated from each other.

> Status (6 Dec 2026): **Phase 1 – Foundation, backend done; frontend not started.** Merged into `main`: shared contracts (PR #1), authentication, employee access and admin APIs (PR #2), the authorization security suite (PR #3) and the money, pricing and tax-rule engine (PR #4). The system is usable **through the API only**: there is no web app yet (`apps/web` arrives with FE-001), so owner activation, login and administration have no browser screens. Production invoicing stays disabled until the CA signs off. See [`docs/DEVELOPMENT_ROADMAP.md`](docs/DEVELOPMENT_ROADMAP.md).

### What is implemented (backend)
- Sessions with Argon2id passwords, CSRF protection, mandatory TOTP for the owner and privileged staff, login throttling, invitation and activation.
- Employees, departments, per-employee permissions with record scopes and sensitive keys, permission templates, delegation limits, resource assignments, access review and an append-only audit log.
- An authorization security suite covering every API route (60 routes) with a mutation check in CI.
- Integer-only money arithmetic, a pure pricing and tax engine, tax rules that need a recorded CA approval, exchange rates, GST registrations and a non-persisting pricing preview.

## Technology
| Layer | Choice |
|---|---|
| Frontend | React, TypeScript, Vite, Tailwind CSS, shadcn/ui, TanStack Query |
| Backend | NestJS (TypeScript), modular monolith |
| Database | PostgreSQL 16, Prisma |
| Shared contracts | Zod schemas + permission registry in `packages/contracts` |
| Money | Integer minor units + basis points in `packages/money` (no floats) |
| Jobs | Postgres outbox (Redis/BullMQ only when justified) |
| Tooling | pnpm workspaces, Turborepo, ESLint, Prettier, Vitest, GitHub Actions |

## Repository structure
```
apps/
  api/                NestJS API            (backend-engineer agent)
  web/                React SPA             (frontend-engineer agent) — not created yet; arrives with FE-001
packages/
  contracts/          Zod schemas, permission registry, API types (orchestrator-owned)
  money/              money/rate primitives (orchestrator-owned)
tooling/              temporary consumer checks proving API (CommonJS) and web (browser) can import contracts
docs/                 product, architecture, security, finance & roadmap specs
.claude/agents/       subagent definitions (frontend-engineer, backend-engineer)
CLAUDE.md             orchestrator guide and hard rules
docker-compose.yml    local Postgres, Mailpit (email), MinIO (object storage)
```

Key documents:
- [`docs/EMPLOYEE_ACCESS_AND_DATA_ISOLATION.md`](docs/EMPLOYEE_ACCESS_AND_DATA_ISOLATION.md): the security model (read before any API work)
- [`docs/API_CONTRACTS.md`](docs/API_CONTRACTS.md), [`docs/DATABASE_DESIGN.md`](docs/DATABASE_DESIGN.md), [`docs/RBAC_PERMISSION_MATRIX.md`](docs/RBAC_PERMISSION_MATRIX.md)
- [`docs/FINANCIAL_AND_GST_RULES.md`](docs/FINANCIAL_AND_GST_RULES.md): money, GST/TCS (production invoicing requires CA sign-off)
- [`docs/DECISION_LOG.md`](docs/DECISION_LOG.md), [`docs/OPEN_QUESTIONS.md`](docs/OPEN_QUESTIONS.md)

## Development setup
Requirements: Node.js ≥ 22.12 (see `.nvmrc`), pnpm 10 (`corepack enable`), Docker (for local services).

```bash
pnpm install
cp .env.example .env      # local-only placeholder values; replace secrets as noted in the file
pnpm db:up                # Postgres :5432, Mailpit UI :8025, MinIO console :9001
pnpm check                # format check, lint, typecheck, tests, build
```

### Database & Prisma
```bash
pnpm db:up                                   # local PostgreSQL 16 (or any disposable Postgres 16)
export DATABASE_URL=postgresql://ghar:ghar_local_only@localhost:5432/ghar_erp
pnpm --filter @ghar/api db:migrate:deploy    # apply prisma/migrations
SEED_ORG_LEGAL_NAME="..." SEED_ORG_TRADE_NAME="..." SEED_OWNER_EMAIL=you@example.com SEED_OWNER_NAME="..." \
  pnpm --filter @ghar/api build && pnpm --filter @ghar/api db:seed   # prints a one-time owner activation link
pnpm test:db                                 # DB integration tests (they DROP and rebuild the schema)
```
The seed never creates a password: the owner activates through the single-use link (72 h). Re-running the seed is safe.

**Blocked network note:** Prisma's CLI downloads its schema engine from `binaries.prisma.sh`. If your network blocks that host, client generation still works with `PRISMA_SCHEMA_ENGINE_BINARY` pointing at any executable that just fails (generation runs on bundled WASM), but migration generation and `migrate deploy` need the real engine. CI's `database` job is the authoritative migration check (decision D-041).

### Environment configuration
All variables are listed in [`.env.example`](.env.example) with **local-development placeholders only**. Real secrets (session secret, field-encryption key, storage keys) must never be committed; production values come from the hosting provider's secret manager. `.env` and `.env.*` are git-ignored.

## Commands
| Command | What it does |
|---|---|
| `pnpm check` | Everything CI runs: `format:check`, `lint`, `typecheck`, `test`, `build` |
| `pnpm test` | Unit tests in all packages (Vitest), no database needed |
| `pnpm test:db` | API integration tests against PostgreSQL (`DATABASE_URL`, destructive) |
| `pnpm lint` / `pnpm typecheck` / `pnpm build` | Individually |
| `pnpm format` | Apply Prettier |
| `pnpm db:up` / `pnpm db:down` | Start/stop local services (`docker compose`; needs a running Docker daemon) |
| `pnpm --filter @ghar/api dev` | Build and start the API on `API_PORT` (needs the variables in `.env.example`) |
| `pnpm --filter @ghar/api db:migrate:deploy` | Apply `prisma/migrations` (needs Prisma's schema engine; see the blocked-network note) |
| `pnpm --filter @ghar/api db:seed` | Seed the organisation and print the owner activation link (after `pnpm --filter @ghar/api build`) |
| `bash apps/api/test/authz/mutation-check.sh` | Weaken each security control in turn and check the suites fail (run from the repo root, `DATABASE_URL` set) |

## Git workflow
- `main` is always a working, verified state. GitHub is the source of truth.
- Work happens on task branches (`feature/<task-id>-<slug>`, e.g. `feature/orc-002-shared-contracts`) and merges into `main` through a reviewed pull request with CI green.
- No force-pushes, no history rewrites, no secrets in commits. Fill in the PR template's security checklist.

## Agent workflow
The project is built with Claude acting as **orchestrator** (architecture, shared contracts, security, money and tax review, integration), plus two lightweight subagents defined in `.claude/agents/`:
- **frontend-engineer** owns `apps/web`
- **backend-engineer** owns `apps/api` and `prisma/`

Agents receive small, task-scoped prompts (task ID, files, doc sections, acceptance tests) and must report changed files and exact test output. Cross-boundary changes, especially to `packages/contracts`, go through the orchestrator. See [`CLAUDE.md`](CLAUDE.md).

## License
Proprietary. © Ghar Beyond. All rights reserved.
