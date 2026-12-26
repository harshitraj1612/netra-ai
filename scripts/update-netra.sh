#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="/Applications/Docker.app/Contents/Resources/bin:$HOME/.docker/bin:$PATH"
if [[ "${1:-}" != "--accept-yolo-license" ]]; then
  echo "Review MODEL_SETUP.md before running this script with --accept-yolo-license."
  exit 2
fi
docker compose up -d --build --wait
bash scripts/repair-models.sh "$@"
