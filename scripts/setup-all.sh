#!/usr/bin/env bash
# Upgrade all services and verify downloadable models without removing volumes.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="/Applications/Docker.app/Contents/Resources/bin:$HOME/.docker/bin:$PATH"
if [[ "${1:-}" != "--accept-model-licenses" ]]; then
  echo "Review MODEL_SETUP.md and the linked model licenses first."
  echo "Usage: bash scripts/setup-all.sh --accept-model-licenses"
  exit 2
fi
if ! docker info >/dev/null 2>&1; then
  if [[ "$(uname -s)" == Darwin ]]; then
    open -a Docker
    for ((i=0;i<90;i++)); do docker info >/dev/null 2>&1 && break; sleep 2; done
  fi
  docker info >/dev/null || { echo "Docker engine is unavailable. Start Docker Desktop and retry."; exit 1; }
fi
# Avoid displaying credentials during routine updates; read the existing file locally if needed.
if [[ ! -f .env.fleet ]]; then
  umask 077
  printf 'FLEET_ADMIN_USER=admin\nFLEET_ADMIN_PASSWORD=%s\nFLEET_DB_PASSWORD=%s\n' "$(openssl rand -hex 16)" "$(openssl rand -hex 32)" > .env.fleet
fi
docker compose --env-file .env.fleet -f compose.yaml -f compose.fleet.yaml up -d --build --wait
failed=0
echo "Checking installed road and driver engines..."
if ! docker compose exec -T backend python check_models.py --require-base --require-road; then
  bash scripts/repair-models.sh --accept-yolo-license --road-damage || failed=1
fi
echo "Checking extended hazard screening..."
if ! docker compose exec -T backend python check_models.py --require-base --require-road --require-hazards; then
  bash scripts/install-hazards.sh || failed=1
fi
echo "Checking optional YOLO11 Small weights..."
if ! docker compose exec -T backend python check_live_model.py --model small; then
  bash scripts/install-small.sh --accept-yolo-license && docker compose exec -T backend python check_live_model.py --model small || failed=1
fi
echo "Checking live Nano with ByteTrack..."
docker compose exec -T backend python check_live_model.py --model nano || failed=1
echo "Final model inference checks..."
docker compose exec -T backend python check_models.py --require-base --require-road --require-hazards || failed=1
echo "Website health:"
curl -fsS http://127.0.0.1:3000/api/health || failed=1
echo
echo "Fleet API health:"
curl -fsS http://127.0.0.1:3000/fleet-api/health || failed=1
echo
docker compose --env-file .env.fleet -f compose.yaml -f compose.fleet.yaml ps
echo "Command Center credentials are stored locally in .env.fleet. Do not share that file or password."
if [[ "$failed" -eq 0 ]]; then
  echo "PASS: services and downloadable model inference checks. Open http://localhost:3000"
else
  echo "One or more checks failed. Review the error above; existing data volumes have not been removed."
fi
exit "$failed"
