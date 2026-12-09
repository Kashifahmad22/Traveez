# Process helpers for scripts/e2e-real-backend.sh (sourced, not executed).
#
# - require_free_port PORT NAME: fails with a clear message when something already listens on PORT, so a
#   stale or unrelated server is never mistaken for the one this run starts.
# - start_owned NAME LOGFILE CMD...: starts CMD in its own process group (setsid) and remembers the group.
#   LOGFILE "-" keeps the caller's stdout/stderr (used for Playwright).
# - stop_owned: TERM to every remembered group, then KILL after a grace period. It signals only the groups
#   this script started, never anything found on a port.
# - install_cleanup_traps [FN]: on EXIT runs stop_owned (then FN, if given); INT and TERM end the script
#   with 130/143 through `exit`, so the same cleanup runs on interruption.

OWNED_PGIDS=()
OWNED_NAMES=()
E2E_STOP_GRACE_SECONDS="${E2E_STOP_GRACE_SECONDS:-10}"

port_in_use() {
  local port="$1"
  (exec 3<>"/dev/tcp/127.0.0.1/${port}") 2>/dev/null
}

require_free_port() {
  local port="$1" name="$2"
  if port_in_use "$port"; then
    echo "ERROR: port ${port} (${name}) is already in use. Another process is listening there," >&2
    echo "       possibly a stale server from an earlier run. Find it (e.g. 'lsof -i :${port}' or 'ss -ltnp'), stop it" >&2
    echo "       and run again; this script will not use or kill a process it did not start." >&2
    return 1
  fi
}

start_owned() {
  local name="$1" log="$2"
  shift 2
  if [ "$log" = "-" ]; then
    setsid "$@" &
  else
    setsid "$@" >"$log" 2>&1 &
  fi
  local pid=$!
  # setsid makes the child the leader of a new process group whose id is its pid. Wait until that group
  # exists, so a stop that follows at once (an early exit or interruption) cannot miss it.
  local _
  for _ in $(seq 1 50); do
    owned_alive "$pid" || ! kill -0 "$pid" 2>/dev/null && break
    sleep 0.02
  done
  OWNED_PGIDS+=("$pid")
  OWNED_NAMES+=("$name")
  LAST_OWNED_PID="$pid"
}

owned_alive() {
  kill -0 -- "-$1" 2>/dev/null
}

stop_owned() {
  local i pgid
  for i in "${!OWNED_PGIDS[@]}"; do
    pgid="${OWNED_PGIDS[$i]}"
    owned_alive "$pgid" && kill -TERM -- "-$pgid" 2>/dev/null || true
  done
  for i in "${!OWNED_PGIDS[@]}"; do
    pgid="${OWNED_PGIDS[$i]}"
    local waited=0
    while owned_alive "$pgid" && [ "$waited" -lt "$((E2E_STOP_GRACE_SECONDS * 10))" ]; do
      sleep 0.1
      waited=$((waited + 1))
    done
    if owned_alive "$pgid"; then
      echo "== ${OWNED_NAMES[$i]} ignored SIGTERM; sending SIGKILL" >&2
      kill -KILL -- "-$pgid" 2>/dev/null || true
      waited=0
      while owned_alive "$pgid" && [ "$waited" -lt 50 ]; do
        sleep 0.1
        waited=$((waited + 1))
      done
    fi
  done
  OWNED_PGIDS=()
  OWNED_NAMES=()
}

install_cleanup_traps() {
  E2E_EXTRA_CLEANUP="${1:-}"
  trap 'stop_owned; if [ -n "$E2E_EXTRA_CLEANUP" ]; then "$E2E_EXTRA_CLEANUP"; fi' EXIT
  trap 'echo "== interrupted" >&2; exit 130' INT
  trap 'echo "== terminated" >&2; exit 143' TERM
}
