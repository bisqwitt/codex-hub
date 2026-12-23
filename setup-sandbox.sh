#!/bin/sh
set -eu
umask 022
test "$(id -u)" = 0 || { echo 'Als root in der Railway-VM ausfuehren.' >&2; exit 1; }
src=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
id codex-worker >/dev/null 2>&1 || useradd -m -s /bin/bash codex-worker
install -d -m 755 /opt/codex-worker/bin /opt/codex-worker/hub
node_bin=$(node -p 'process.execPath')
install -m 755 "$node_bin" /opt/codex-worker/bin/node
node_root=$(dirname "$(dirname "$node_bin")")
if [ -d "$node_root/lib/node_modules/npm" ]; then
  install -d -m 755 /opt/codex-worker/lib/node_modules
  cp -a "$node_root/lib/node_modules/npm" /opt/codex-worker/lib/node_modules/
  ln -sfn ../lib/node_modules/npm/bin/npm-cli.js /opt/codex-worker/bin/npm
  ln -sfn ../lib/node_modules/npm/bin/npx-cli.js /opt/codex-worker/bin/npx
fi
if [ ! -x /opt/codex-worker/node_modules/.bin/codex ]; then npm install --prefix /opt/codex-worker @openai/codex@latest; fi
for file in codex.mjs worker.mjs validation.mjs sandbox-runner.mjs github-shared.mjs github-git.mjs; do
  install -m 644 "$src/$file" "/opt/codex-worker/hub/$file"
done
install -m 755 "$src/github-askpass.sh" /opt/codex-worker/hub/github-askpass.sh
getent group codex-projects >/dev/null || groupadd codex-projects
id codex-git >/dev/null 2>&1 || useradd -m -s /bin/bash codex-git
usermod -aG codex-projects codex-worker
usermod -aG codex-projects codex-git
install -d -o root -g codex-projects -m 3770 /data/projects
install -d -o codex-worker -g codex-worker -m 700 /home/codex-worker/.codex /data/projects/start
install -d -o codex-git -g codex-projects -m 2750 /data/projects/github
install -d -o codex-git -g codex-git -m 700 /home/codex-git/repositories
chmod 700 /home/codex-git
echo 'Worker eingerichtet. Codex als codex-worker anmelden.'
