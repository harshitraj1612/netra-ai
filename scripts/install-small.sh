#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="/Applications/Docker.app/Contents/Resources/bin:$HOME/.docker/bin:$PATH"
[[ "${1:-}" == "--accept-yolo-license" ]] || { echo "Review MODEL_SETUP.md and Ultralytics terms first, then use --accept-yolo-license"; exit 2; }
tmp="$(mktemp -d)";trap 'rm -rf "$tmp"' EXIT
curl -fL --retry 4 --connect-timeout 20 --max-time 600 -o "$tmp/yolo11s.pt" 'https://github.com/ultralytics/assets/releases/download/v8.3.0/yolo11s.pt' || curl -fL --retry 4 --connect-timeout 20 --max-time 600 -o "$tmp/yolo11s.pt" 'https://huggingface.co/Ultralytics/YOLO11/resolve/main/yolo11s.pt'
docker compose cp "$tmp/yolo11s.pt" backend:/models/.yolo11s-incoming
docker compose exec -T backend python - <<'PY'
from pathlib import Path
import zipfile
p=Path("/models/.yolo11s-incoming")
try:
    with zipfile.ZipFile(p) as z:
        if not z.namelist() or z.testzip() is not None: raise ValueError("Corrupt model")
    p.replace("/models/yolo11s.pt")
    print("Installed official YOLO11 Small")
finally:
    p.unlink(missing_ok=True)
PY
