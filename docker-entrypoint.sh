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

  USER_NAME=$(id -un "$PUID")

  chown -R "${PUID}:${PGID}" "${CONFIG_DIR:-/config}"

  for dev in /dev/dri/renderD* /dev/dri/card*; do
    if [ -e "$dev" ]; then
      DEV_GID=$(stat -c '%g' "$dev")
      GROUP_NAME=$(getent group "$DEV_GID" | cut -d: -f1)
      if [ -z "$GROUP_NAME" ]; then
        GROUP_NAME="dri_host_${DEV_GID}"
        groupadd -o -g "$DEV_GID" "$GROUP_NAME"
      fi
      usermod -aG "$GROUP_NAME" "$USER_NAME" 2>/dev/null || true
    fi
  done

  exec gosu "${USER_NAME}:${PGID}" "$@"
fi

exec "$@"