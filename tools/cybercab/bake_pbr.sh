#!/usr/bin/env bash
# Generate procedural PBR maps and bake them into public/models/cybercab.glb.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
python3 tools/cybercab/gen_pbr_maps.py
npm i --no-save @gltf-transform/core @gltf-transform/extensions @gltf-transform/functions meshoptimizer
node tools/cybercab/bake_pbr.mjs "$@"
