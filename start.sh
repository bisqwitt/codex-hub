#!/bin/sh
set -eu
umask 077
test -n "${RAILWAY_PROJECT_ID:-}" && test "${RAILWAY_VOLUME_MOUNT_PATH:-}" = /data || exit 1
chown root:root /data
chmod 711 /data
install -d -m 700 /data/private
install -d -o node -g node -m 700 /data/state /data/projects /data/codex
if [ ! -e /data/projects/start ]; then mkdir /data/projects/start && chown node:node /data/projects/start; fi
if [ ! -e /data/private/login-code ]; then
  node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))" > /data/private/login-code
fi
exec gosu node node server.mjs < /data/private/login-code
