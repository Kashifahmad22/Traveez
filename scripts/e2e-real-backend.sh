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
PIDS=()
cleanup() {
  for pid in "${PIDS[@]:-}"; do
    [ -n "$pid" ] && kill "$pid" 2>/dev/null || true
  done
}
trap cleanup EXIT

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
node apps/api/dist/main.js >"$LOG_DIR/api.log" 2>&1 &
PIDS+=("$!")
wait_for "http://localhost:${API_PORT}/api/v1/health" "API"

echo "== start web (vite preview) on :5173"
pnpm --filter @ghar/web exec vite preview --port 5173 --strictPort >"$LOG_DIR/web.log" 2>&1 &
PIDS+=("$!")
wait_for "http://localhost:5173/" "web"
# Same-origin proxy check: the API must answer through the web origin.
wait_for "http://localhost:5173/api/v1/health" "web -> API proxy"

# Throwaway owner credentials handed from the auth project to the admin project; never kept.
rm -rf "$ROOT/apps/web/e2e/.state"
trap 'cleanup; rm -rf "$ROOT/apps/web/e2e/.state"' EXIT

echo "== run Playwright"
export E2E_BASE_URL="http://localhost:5173"
pnpm --filter @ghar/web exec playwright test
