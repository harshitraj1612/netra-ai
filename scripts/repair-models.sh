#!/usr/bin/env bash
# Host-only repair, preserves existing Docker volumes and Tailscale configuration.
set -euo pipefail
if [[ "${1:-}" != "--accept-yolo-license" ]]; then
  echo "Review MODEL_SETUP.md (including third-party road model terms)."
  echo "Usage: bash scripts/repair-models.sh --accept-yolo-license [--road-damage]"
  exit 2
fi
cd "$(dirname "$0")/.."
export PATH="/Applications/Docker.app/Contents/Resources/bin:$HOME/.docker/bin:$PATH"
docker compose exec -T backend true
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
failed=0
install_one() {
  local name="$1"; shift
  local url
  for url in "$@"; do
    echo "Downloading $name from $url"
    if ! curl -fL --retry 2 --retry-delay 2 --connect-timeout 15 --max-time 180 -o "$tmp/$name" "$url"; then
      continue
    fi
    docker compose cp "$tmp/$name" "backend:/models/.$name.incoming" || continue
    if docker compose exec -T backend python - "$name" <<'PY'
import sys, zipfile
from pathlib import Path
name=sys.argv[1]
p=Path("/models")/("."+name+".incoming")
try:
    if name.endswith(".onnx"):
        from road_damage import RoadDamage
        import numpy as np
        RoadDamage(p).infer(np.zeros((320,320,3),dtype=np.uint8))
    else:
        with zipfile.ZipFile(p) as z:
            if not z.namelist() or z.testzip() is not None:
                raise ValueError("Corrupt model archive")
    p.replace(Path("/models")/name)
    print("Installed",name,flush=True)
finally:
    p.unlink(missing_ok=True)
PY
    then return 0; fi
  done
  echo "Host download failed for $name"
  return 1
}
install_one yolo11n.pt 'https://github.com/ultralytics/assets/releases/download/v8.3.0/yolo11n.pt' 'https://huggingface.co/Ultralytics/YOLO11/resolve/main/yolo11n.pt' || {
  echo "Trying Docker network for YOLO..."
  docker compose exec -T backend python install_models.py --accept-yolo-license --force || failed=1
}
install_one face_landmarker.task 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task' || {
  echo "Trying Docker network for Face Landmarker..."
  docker compose exec -T backend python install_models.py --face --force || failed=1
}
check_args=(--require-base)
if [[ "${2:-}" == "--road-damage" ]]; then
  install_one road-damage.onnx 'https://huggingface.co/datasets/SafeVixAI/SafeVixAI-Dataset-Hub/resolve/92f96fe5f6ee248129337b905966938ee825d58e/data/frontend/public/models/pothole.onnx' 'https://huggingface.co/SafeVixAI/pothole-detector-yolov8n/resolve/main/pothole.onnx' || failed=1
  check_args+=(--require-road)
fi
echo "Checking model engines with actual inference..."
docker compose exec -T backend python check_models.py "${check_args[@]}" || failed=1
echo "Website health:"
curl -fsS http://127.0.0.1:3000/api/health || failed=1
echo
exit "$failed"
