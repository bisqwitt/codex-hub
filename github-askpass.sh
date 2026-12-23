#!/bin/sh
set -eu
case "$1" in
  *Username*) printf '%s\n' 'x-access-token' ;;
  *Password*) printf '%s\n' "${CODEX_GITHUB_GIT_TOKEN:?}" ;;
  *) exit 1 ;;
esac
