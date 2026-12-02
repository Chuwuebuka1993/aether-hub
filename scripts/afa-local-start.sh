#!/usr/bin/env sh
set -eu

if [ ! -f services/model-router/router.mjs ] || [ ! -f services/local-gateway/server.mjs ]; then
  printf '%s\n' 'Run this script from the AFA HUB repository root.' >&2
  exit 1
fi

if [ -z "${AFA_ROUTER_TOKEN:-}" ] || [ "${#AFA_ROUTER_TOKEN}" -lt 32 ]; then
  printf '%s\n' 'Set AFA_ROUTER_TOKEN to a random value of at least 32 characters first.' >&2
  exit 1
fi
if [ -z "${AFA_LOGIN_PASSWORD_HASH:-}" ]; then
  printf '%s\n' 'Set AFA_LOGIN_PASSWORD_HASH to the scrypt hash for your owner password first.' >&2
  exit 1
fi

AFA_GATEWAY_PORT="${AFA_GATEWAY_PORT:-8080}"
PORT="${PORT:-8787}"
AFA_GATEWAY_HOST=127.0.0.1
HOST=127.0.0.1
AFA_ALLOWED_ORIGINS="${AFA_ALLOWED_ORIGINS:-http://127.0.0.1:${AFA_GATEWAY_PORT}}"
AFA_COOKIE_SECURE="${AFA_COOKIE_SECURE:-false}"
AFA_ALLOW_PAID="${AFA_ALLOW_PAID:-false}"
AFA_MEMORY_ENABLED="${AFA_MEMORY_ENABLED:-true}"
AFA_MEMORY_DB_PATH="${AFA_MEMORY_DB_PATH:-${HOME}/.local/share/afa/afa-memory.sqlite}"
AFA_AUDIT_ENABLED="${AFA_AUDIT_ENABLED:-true}"
AFA_AUDIT_DB_PATH="${AFA_AUDIT_DB_PATH:-${HOME}/.local/share/afa/afa-audit.sqlite}"
export AFA_GATEWAY_PORT AFA_GATEWAY_HOST PORT HOST AFA_ALLOWED_ORIGINS AFA_COOKIE_SECURE AFA_ALLOW_PAID AFA_MEMORY_ENABLED AFA_MEMORY_DB_PATH AFA_AUDIT_ENABLED AFA_AUDIT_DB_PATH

router_pid=
cleanup() {
  if [ -n "${router_pid:-}" ] && kill -0 "$router_pid" 2>/dev/null; then
    kill "$router_pid" 2>/dev/null || true
    wait "$router_pid" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

node services/model-router/router.mjs &
router_pid=$!

if ! node --input-type=module -e '
const url = "http://127.0.0.1:" + (process.env.PORT || "8787") + "/health";
for (let attempt = 0; attempt < 50; attempt++) {
  try { const response = await fetch(url); if (response.ok) process.exit(0); } catch {}
  await new Promise(resolve => setTimeout(resolve, 200));
}
process.exit(1);
'; then
  printf '%s\n' 'AFA model router did not become ready within 10 seconds.' >&2
  exit 1
fi

printf 'Starting AFA HUB at http://127.0.0.1:%s\n' "$AFA_GATEWAY_PORT"
node services/local-gateway/server.mjs
