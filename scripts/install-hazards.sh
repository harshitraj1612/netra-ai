#!/usr/bin/env bash
# Run on Docker host. Official safetensors only; pinned upstream revision.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="/Applications/Docker.app/Contents/Resources/bin:$HOME/.docker/bin:$PATH"
docker compose exec -T backend true
base='https://huggingface.co/IDEA-Research/grounding-dino-tiny/resolve/a2bb814dd30d776dcf7e30523b00659f4f141c71'
cache="$HOME/.cache/netra-ai/grounding-dino-a2bb814"
mkdir -p "$cache"
for file in config.json preprocessor_config.json tokenizer.json tokenizer_config.json special_tokens_map.json added_tokens.json vocab.txt model.safetensors; do
  if [[ ! -s "$cache/$file" ]]; then
    echo "Downloading $file"
    curl -fL --retry 4 --connect-timeout 20 --max-time 1800 -o "$cache/$file.part" "$base/$file"
    mv "$cache/$file.part" "$cache/$file"
  fi
done
docker compose exec -T backend mkdir -p /models/.grounding-dino-incoming
docker compose cp "$cache/." backend:/models/.grounding-dino-incoming/
docker compose exec -T backend python - <<'PY'
from pathlib import Path
import numpy as np
import shutil
from hazard_screening import HazardScreening
root=Path("/models")
incoming=root/".grounding-dino-incoming"
for camera in ("Road","Driver"):
    model=HazardScreening(incoming,camera)
    model.infer(np.zeros((320,320,3),dtype=np.uint8))
    del model
target=root/"grounding-dino"
backup=root/".grounding-dino-previous"
if backup.exists(): shutil.rmtree(backup)
if target.exists(): target.rename(backup)
try: incoming.rename(target)
except Exception:
    if backup.exists(): backup.rename(target)
    raise
if backup.exists(): shutil.rmtree(backup)
print("Grounding DINO installed and inference tested")
PY
docker compose exec -T backend python check_models.py --require-base --require-road --require-hazards
curl -fsS http://127.0.0.1:3000/api/health
echo
