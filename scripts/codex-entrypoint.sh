#!/bin/sh
set -eu

# File permissions alone cannot prove that the host file is masked.
if ! grep -Eq '^[^ ]+ [^ ]+ [^ ]+ [^ ]+ /workspace/\.env ro(,| )' /proc/self/mountinfo ||
   [ ! -f /workspace/.env ] || [ -L /workspace/.env ] || [ -s /workspace/.env ]; then
  echo "Запуск Codex заблокирован. Для /workspace/.env нужен отдельный пустой файл, смонтированный только для чтения. Используйте npm run codex на хосте." >&2
  exit 1
fi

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
