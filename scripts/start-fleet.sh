#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="/Applications/Docker.app/Contents/Resources/bin:$HOME/.docker/bin:$PATH"
docker info >/dev/null
if [[ ! -f .env.fleet ]]; then
  umask 077
  printf 'FLEET_ADMIN_USER=admin\nFLEET_ADMIN_PASSWORD=%s\nFLEET_DB_PASSWORD=%s\n' "$(openssl rand -hex 16)" "$(openssl rand -hex 32)" > .env.fleet
fi
docker compose --env-file .env.fleet -f compose.yaml -f compose.fleet.yaml up -d --build --wait
echo "Fleet login user: $(sed -n 's/^FLEET_ADMIN_USER=//p' .env.fleet)"
echo "Fleet login password: $(sed -n 's/^FLEET_ADMIN_PASSWORD=//p' .env.fleet)"
echo "Keep these private. Open http://localhost:3000"
