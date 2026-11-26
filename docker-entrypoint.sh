#!/bin/sh
set -e

PUID="${PUID:-99}"
PGID="${PGID:-100}"
UMASK="${UMASK:-022}"

umask "$UMASK"

mkdir -p "${CONFIG_DIR:-/config}" "${MEDIA_DIR:-/media}"

if [ "$(id -u)" = "0" ]; then
  if ! getent group "$PGID" >/dev/null 2>&1; then
    groupadd -o -g "$PGID" appgroup
  fi
  if ! id -u "$PUID" >/dev/null 2>&1; then
    useradd -l -o -u "$PUID" -g "$PGID" -d /app -s /bin/sh appuser 2>/dev/null || true
  fi

  chown -R "${PUID}:${PGID}" "${CONFIG_DIR:-/config}"
  exec gosu "${PUID}:${PGID}" "$@"
fi

exec "$@"
