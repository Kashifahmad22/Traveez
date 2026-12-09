#!/usr/bin/env bash
# FE-001 login E2E against the real API and PostgreSQL (no mocks).
#
# DESTRUCTIVE: DATABASE_URL must point at an EMPTY, disposable PostgreSQL 16 database. The script
# applies migrations (unless E2E_SKIP_MIGRATE=1), seeds an organisation and an invited owner, starts
# the API and the built web app (vite preview, which proxies /api to the API on the same origin), and
# runs Playwright. Secrets are generated per run and never written to disk.
#
# Usage (from the repo root):
#   DATABASE_URL=postgresql://... bash scripts/e2e-real-backend.sh
# Optional: E2E_SKIP_MIGRATE=1 (schema already applied), PLAYWRIGHT_CHROME_CHANNEL=chrome (use an
# installed Chrome instead of Playwright's Chromium), API_PORT (default 3000), WEB_PORT is fixed at 5173.
# Both ports must be free: the script stops with an error if anything already listens there, and on exit or
# interruption it stops only the servers it started (scripts/lib/e2e-process.sh, tested by
# scripts/e2e-process.test.sh).
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL must point at an empty disposable database}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

export NODE_ENV=test
export API_PORT="${API_PORT:-3000}"
export APP_ORIGIN="http://localhost:5173"
# Local http only: the browser drops Secure cookies on http://localhost in some engines.
export COOKIE_SECURE=false
SESSION_SECRET="$(openssl rand -base64 48)"
FIELD_ENCRYPTION_KEY="$(openssl rand -base64 32)"
export SESSION_SECRET FIELD_ENCRYPTION_KEY
export SEED_ORG_LEGAL_NAME="E2E Test Travels Private Limited"
export SEED_ORG_TRADE_NAME="E2E Test Travels"
export SEED_OWNER_NAME="E2E Owner"
export SEED_OWNER_EMAIL="e2e-owner@example.test"
export API_PROXY_TARGET="http://localhost:${API_PORT}"

LOG_DIR="${E2E_LOG_DIR:-$ROOT/apps/web/test-results/e2e-logs}"
mkdir -p "$LOG_DIR"
WEB_PORT=5173
# shellcheck source=lib/e2e-process.sh
source "$ROOT/scripts/lib/e2e-process.sh"

# Cleanup stops only the API and web servers this run started (their own process groups), on normal
# exit, on failure and on interruption (INT/TERM end the script through `exit`, which runs the EXIT trap).
remove_e2e_state() { rm -rf "$ROOT/apps/web/e2e/.state"; }
install_cleanup_traps remove_e2e_state

# Fail fast, before building, if a stale or unrelated server holds a port this run needs.
require_free_port "$API_PORT" "API"
require_free_port "$WEB_PORT" "web"

wait_for() {
  local url="$1" name="$2"
  for _ in $(seq 1 60); do
    if curl -fsS -o /dev/null "$url"; then return 0; fi
    sleep 1
  done
  echo "$name did not become ready at $url" >&2
  return 1
}

echo "== build workspace packages, API and web"
pnpm --filter @ghar/contracts --filter @ghar/money build
pnpm --filter @ghar/api build
pnpm --filter @ghar/web build

if [ "${E2E_SKIP_MIGRATE:-0}" != "1" ]; then
  echo "== apply migrations"
  pnpm --filter @ghar/api db:migrate:deploy
fi

echo "== seed (organisation + invited owner)"
SEED_OUT="$(pnpm --silent --filter @ghar/api db:seed)"
echo "$SEED_OUT" | grep -v "/activate#token=" || true
E2E_OWNER_ACTIVATION_URL="$(echo "$SEED_OUT" | grep -o 'http://localhost:5173/activate#token=[A-Za-z0-9_-]*' | head -n1)"
if [ -z "$E2E_OWNER_ACTIVATION_URL" ]; then
  echo "Seed did not print an owner activation link (is the database empty?)" >&2
  exit 1
fi
export E2E_OWNER_ACTIVATION_URL E2E_OWNER_EMAIL="$SEED_OWNER_EMAIL" E2E_OWNER_NAME="$SEED_OWNER_NAME"

echo "== start API on :$API_PORT"
require_free_port "$API_PORT" "API"
start_owned "API" "$LOG_DIR/api.log" node apps/api/dist/main.js
API_PID="$LAST_OWNED_PID"
wait_for "http://localhost:${API_PORT}/api/v1/health" "API"
# The health answer must come from the API this run started, not from something that took the port.
if ! kill -0 "$API_PID" 2>/dev/null; then
  echo "ERROR: the API started by this run exited (see $LOG_DIR/api.log); refusing to test another process" >&2
  exit 1
fi

echo "== start web (vite preview) on :$WEB_PORT"
require_free_port "$WEB_PORT" "web"
start_owned "web" "$LOG_DIR/web.log" pnpm --filter @ghar/web exec vite preview --port "$WEB_PORT" --strictPort
wait_for "http://localhost:5173/" "web"
# Same-origin proxy check: the API must answer through the web origin.
wait_for "http://localhost:5173/api/v1/health" "web -> API proxy"

# Throwaway owner credentials handed from the auth project to the admin project; never kept (cleanup).
rm -rf "$ROOT/apps/web/e2e/.state"

echo "== run Playwright"
export E2E_BASE_URL="http://localhost:5173"
# In its own owned group and awaited, so an INT/TERM is handled at once and cleanup stops Playwright too
# (a plain background job would ignore SIGINT and outlive the script).
start_owned "Playwright" - pnpm --filter @ghar/web exec playwright test
PLAYWRIGHT_PID="$LAST_OWNED_PID"
set +e
wait "$PLAYWRIGHT_PID"
STATUS=$?
set -e
exit "$STATUS"
