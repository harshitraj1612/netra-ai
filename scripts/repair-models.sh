#!/usr/bin/env bash
# Run on the Docker HOST, not inside the backend. No volumes are removed.
set -euo pipefail
if [[ "${1:-}" != "--accept-yolo-license" ]]; then
  echo "Review MODEL_SETUP.md and https://www.ultralytics.com/license, then run:"
  echo "bash scripts/repair-models.sh --accept-yolo-license"
  exit 2
fi
cd "$(dirname "$0")/.."
export PATH="/Applications/Docker.app/Contents/Resources/bin:$HOME/.docker/bin:$PATH"
docker compose exec -T backend true
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
failed=0
install_one() {
  local name="$1" url="$2"
  echo "Downloading $name on the host (bypassing container network)..."
  if ! curl --fail --location --retry 5 --retry-delay 2 --connect-timeout 20 --max-time 180 --output "$tmp/$name" "$url"; then
    echo "Download failed: $name"; return 1
  fi
  docker compose cp "$tmp/$name" "backend:/models/.$name.incoming" || return 1
  # Validate archive before atomically replacing the previous file.
  docker compose exec -T backend python - "$name" <<'PY'
import sys, zipfile
from pathlib import Path
name=sys.argv[1]
p=Path("/models")/("."+name+".incoming")
try:
    with zipfile.ZipFile(p) as z:
        if not z.namelist() or z.testzip() is not None:
            raise ValueError("Corrupt model archive")
    p.replace(Path("/models")/name)
    print("Installed",name)
finally:
    p.unlink(missing_ok=True)
PY
}
install_one yolo11n.pt 'https://github.com/ultralytics/assets/releases/download/v8.3.0/yolo11n.pt' || failed=1
install_one face_landmarker.task 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task' || failed=1
echo "Checking the actual detector engines..."
docker compose exec -T backend python check_models.py --require-base || failed=1
echo "Website health:"
curl -fsS http://127.0.0.1:3000/api/health || failed=1
echo
exit "$failed"
