#!/usr/bin/env bash
# Tests for scripts/lib/e2e-process.sh and the port preflight of scripts/e2e-real-backend.sh.
# Needs bash, python3 and setsid; no database, no build. Run from anywhere:
#   bash scripts/e2e-process.test.sh
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LIB="$ROOT/scripts/lib/e2e-process.sh"
TMP="$(mktemp -d)"
FAILS=0
STRAYS=()
trap 'for p in "${STRAYS[@]:-}"; do [ -n "$p" ] && kill -KILL -- "$p" 2>/dev/null; done; rm -rf "$TMP"' EXIT

pass() { echo "ok   - $1"; }
fail() { echo "FAIL - $1" >&2; FAILS=$((FAILS + 1)); }
check() { if eval "$2"; then pass "$1"; else fail "$1"; fi; }
alive() { kill -0 "$1" 2>/dev/null; }
group_alive() { kill -0 -- "-$1" 2>/dev/null; }
# A killed process stays visible until its parent reaps it, so "gone" is polled for up to 5 s.
group_gone() { for _ in $(seq 1 50); do group_alive "$1" || return 0; sleep 0.1; done; return 1; }

free_port() { python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])'; }
# A foreign listener: stands in for a stale API from an earlier run.
listen_on() {
  python3 -c 'import socket,sys,time; s=socket.socket(); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1); s.bind(("127.0.0.1", int(sys.argv[1]))); s.listen(); time.sleep(300)' "$1" &
  LISTENER=$!
  STRAYS+=("$LISTENER")
  for _ in $(seq 1 50); do (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null && return 0; sleep 0.1; done
  return 1
}
# Runs a command with SIGINT/SIGTERM at their defaults (a background job of a script starts with SIGINT
# ignored). exec, so that "with_default_signals ... &" leaves $! naming the command, not a subshell.
with_default_signals() {
  exec python3 -c 'import os,signal,sys; signal.signal(signal.SIGINT, signal.SIG_DFL); signal.signal(signal.SIGTERM, signal.SIG_DFL); os.execvp(sys.argv[1], sys.argv[1:])' "$@"
}

# shellcheck source=lib/e2e-process.sh
source "$LIB"

echo "# port detection"
PORT="$(free_port)"
check "a free port is not reported as in use" '! port_in_use "$PORT"'
listen_on "$PORT" || fail "listener did not start"
check "a port with a listener is reported as in use" 'port_in_use "$PORT"'
MSG="$(require_free_port "$PORT" "API" 2>&1)"; RC=$?
check "require_free_port fails on an occupied port" '[ "$RC" -ne 0 ]'
check "the failure names the port and says it is in use" '[[ "$MSG" == *"port $PORT (API) is already in use"* ]]'

echo "# e2e-real-backend.sh refuses an occupied API port before building"
START=$SECONDS
OUT="$(DATABASE_URL=postgresql://unused@127.0.0.1:1/unused API_PORT="$PORT" E2E_LOG_DIR="$TMP/logs" \
  timeout 60 bash "$ROOT/scripts/e2e-real-backend.sh" 2>&1)"; RC=$?
check "the script exits non-zero" '[ "$RC" -ne 0 ] && [ "$RC" -ne 124 ]'
check "the script fails within seconds" '[ $((SECONDS - START)) -lt 15 ]'
check "the script says the API port is in use" '[[ "$OUT" == *"port $PORT (API) is already in use"* ]]'
check "the script builds nothing and starts nothing" '[[ "$OUT" != *"== build"* && "$OUT" != *"== start API"* ]]'
check "the script leaves the process it did not start running" 'alive "$LISTENER"'
kill "$LISTENER" 2>/dev/null; wait "$LISTENER" 2>/dev/null

echo "# stop_owned stops only owned groups, killing one that ignores SIGTERM"
sleep 300 &
UNRELATED=$!
STRAYS+=("$UNRELATED")
E2E_STOP_GRACE_SECONDS=1
start_owned "stubborn" "$TMP/stubborn.log" bash -c 'trap "" TERM; sleep 300 & wait'
STUBBORN=$LAST_OWNED_PID
STRAYS+=("-$STUBBORN")
start_owned "polite" "$TMP/polite.log" sleep 300
POLITE=$LAST_OWNED_PID
STRAYS+=("-$POLITE")
sleep 0.3
check "owned groups are running" 'group_alive "$STUBBORN" && group_alive "$POLITE"'
MSG="$(stop_owned 2>&1)"
check "the SIGTERM-ignoring group is gone" 'group_gone "$STUBBORN"'
check "the polite group is gone" 'group_gone "$POLITE"'
check "stop_owned reports the SIGKILL" '[[ "$MSG" == *"stubborn ignored SIGTERM; sending SIGKILL"* ]]'
check "an unrelated process is untouched" 'alive "$UNRELATED"'
kill "$UNRELATED" 2>/dev/null; wait "$UNRELATED" 2>/dev/null

# A script built like e2e-real-backend.sh: owned server, cleanup traps, a long foreground step.
cat >"$TMP/harness.sh" <<HARNESS
set -euo pipefail
source "$LIB"
E2E_STOP_GRACE_SECONDS=1
extra() { echo extra-cleanup-ran >"$TMP/extra.\$1"; }
install_cleanup_traps "extra_\$1"
eval "extra_\$1() { extra \$1; }"
start_owned "server" "$TMP/server.log" bash -c 'trap "" TERM; sleep 300 & wait'
echo "\$LAST_OWNED_PID" >"$TMP/pgid.\$1"
if [ "\$1" = normal ]; then exit 0; fi
start_owned "foreground" - sleep 300
wait "\$LAST_OWNED_PID"
HARNESS

for sig in normal INT TERM; do
  echo "# cleanup on $sig"
  rm -f "$TMP/pgid.$sig" "$TMP/extra.$sig"
  with_default_signals bash "$TMP/harness.sh" "$sig" 2>"$TMP/harness.$sig.err" &
  H=$!
  for _ in $(seq 1 50); do [ -s "$TMP/pgid.$sig" ] && break; sleep 0.1; done
  PG="$(cat "$TMP/pgid.$sig" 2>/dev/null || echo 0)"
  STRAYS+=("-$PG")
  if [ "$sig" != normal ]; then
    check "the owned server runs before the $sig" 'group_alive "$PG"'
    kill "-$sig" "$H"
  fi
  wait "$H"; RC=$?
  case "$sig" in normal) WANT=0 ;; INT) WANT=130 ;; TERM) WANT=143 ;; esac
  check "the script exits with $WANT on $sig" '[ "$RC" -eq "$WANT" ]'
  check "the owned server is stopped on $sig" '[ "$PG" != 0 ] && group_gone "$PG"'
  check "the extra cleanup ran on $sig" '[ -s "$TMP/extra.$sig" ]'
done

if [ "$FAILS" -ne 0 ]; then
  echo "$FAILS check(s) failed" >&2
  exit 1
fi
echo "all checks passed"
