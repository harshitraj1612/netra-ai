#!/usr/bin/env bash
# Native Apple Silicon service. Keep this terminal open; no LAN binding.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="/Applications/Docker.app/Contents/Resources/bin:$HOME/.docker/bin:$PATH"
if [[ "$(uname -s)" != Darwin ]]; then echo "Native MPS requires macOS"; exit 2; fi
PYTHON="${NETRA_PYTHON:-python3.11}"
"$PYTHON" -m venv .live-venv
.live-venv/bin/python -m pip install 'torch==2.7.1' 'torchvision==0.22.1' 'ultralytics==8.3.120' 'numpy==1.26.4' 'opencv-python==4.11.0.86' 'fastapi==0.115.12' 'uvicorn==0.34.2' 'websockets==15.0.1' 'lap==0.5.12'
mkdir -p .live-models
docker compose cp backend:/models/yolo11n.pt .live-models/yolo11n.pt
if docker compose exec -T backend test -f /models/yolo11s.pt; then docker compose cp backend:/models/yolo11s.pt .live-models/yolo11s.pt; fi
export MODEL_DIR="$PWD/.live-models" YOLO_AUTOINSTALL=false PYTORCH_ENABLE_MPS_FALLBACK=1
.live-venv/bin/python -c 'import torch; print("MPS available:",torch.backends.mps.is_available())'
echo "In a second terminal, route only /api/live to the native service:"
if [[ -f .env.fleet ]]; then
  echo 'NETRA_LIVE_UPSTREAM=host.docker.internal:8765 docker compose --env-file .env.fleet -f compose.yaml -f compose.fleet.yaml up -d --no-deps frontend'
  echo 'To revert: NETRA_LIVE_UPSTREAM=backend:8000 docker compose --env-file .env.fleet -f compose.yaml -f compose.fleet.yaml up -d --no-deps frontend'
else
  echo 'NETRA_LIVE_UPSTREAM=host.docker.internal:8765 docker compose up -d --no-deps frontend'
  echo 'To revert: NETRA_LIVE_UPSTREAM=backend:8000 docker compose up -d --no-deps frontend'
fi
exec .live-venv/bin/python -m uvicorn live_detection:app --app-dir backend --host 127.0.0.1 --port 8765
