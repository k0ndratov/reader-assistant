#!/bin/sh
set -eu

case "${1:-}" in
  login|logout|--version|-V|--help|-h)
    exec codex "$@"
    ;;
esac

npm ci --no-audit --no-fund
if ! codex login status >/dev/null 2>&1; then
  codex login --device-auth
fi
# Docker provides the filesystem/process boundary; nested namespaces are unavailable.
exec codex -c 'sandbox_mode="danger-full-access"' -c 'approval_policy="on-request"' "$@"
