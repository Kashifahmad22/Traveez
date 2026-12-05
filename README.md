# Ghar Beyond ERP (Traveez)

A business management platform for **Ghar Beyond**, an Indian travel agency that designs customised domestic and international holiday packages.

It covers the full customer journey (enquiry → itinerary → quotation PDF on WhatsApp → booking → instalment payments → GST invoicing) with **admin-controlled, backend-enforced employee access**. For example, sales staff never see supplier costs, and hotel and transport teams are isolated from each other.

> Status: **Phase 1 – Foundation** in progress. ORC-001 (monorepo) is done; ORC-002 (shared contracts) is on `feature/orc-002-shared-contracts` awaiting review. No application features are implemented yet. See [`docs/DEVELOPMENT_ROADMAP.md`](docs/DEVELOPMENT_ROADMAP.md).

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
  api/                NestJS API            (backend-engineer agent) — created in BE-001
  web/                React SPA             (frontend-engineer agent) — created in FE-001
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

### Environment configuration
All variables are listed in [`.env.example`](.env.example) with **local-development placeholders only**. Real secrets (session secret, field-encryption key, storage keys) must never be committed; production values come from the hosting provider's secret manager. `.env` and `.env.*` are git-ignored.

## Commands
| Command | What it does |
|---|---|
| `pnpm check` | Everything CI runs: `format:check`, `lint`, `typecheck`, `test`, `build` |
| `pnpm test` | Unit tests in all packages (Vitest) |
| `pnpm lint` / `pnpm typecheck` / `pnpm build` | Individually |
| `pnpm format` | Apply Prettier |
| `pnpm db:up` / `pnpm db:down` | Start/stop local services |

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
