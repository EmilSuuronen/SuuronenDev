#!/usr/bin/env bash
# Builds the CRT monitor in public/crt: needs Blender 4.2+, and Python with numpy and Pillow.
# "draft" bakes at half size with few samples.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -d /usr/lib/wsl/lib ] && export LD_LIBRARY_PATH=/usr/lib/wsl/lib   # lets Blender find the GPU on WSL
[ "${1:-}" = draft ] && export SAMPLES=48 SCALE=0.5
export BAKE_DIR=${BAKE_DIR:-$(mktemp -d)}
mkdir -p public/crt
run() { BAKE=$1 blender -b --python-exit-code 1 -P scripts/build-crt-monitor.py >"$BAKE_DIR/log-$1.txt" 2>&1 || { tail -20 "$BAKE_DIR/log-$1.txt"; exit 1; }; }
run "" & export_job=$!
run case      # one at a time: two bakes on the same GPU stall each other
run details
wait $export_job
python3 - <<'P'
import os
import numpy as np
from PIL import Image
# One exposure per layer, shared by both meshes, so they match where they touch.
for layer, white in (("room", 0.32), ("glow", 0.16)):
    for mesh in ("case", "details"):
        a = np.clip(np.load(f"{os.environ['BAKE_DIR']}/{mesh}-{layer}.npy") / white, 0, 1)
        a = np.where(a <= 0.0031308, a * 12.92, 1.055 * a ** (1 / 2.4) - 0.055)
        dither = np.random.default_rng(1).random(a.shape) - 0.5
        Image.fromarray(np.clip(a * 255 + 0.5 + dither, 0, 255).astype(np.uint8)).save(f"public/crt/{mesh}-{layer}.webp", quality=92, method=6)
P
ls -la public/crt
