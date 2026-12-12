# Still regression harness

Forced **Medium** and **High** walk + chase canvas stills at **1440×900**, framed like the Congress Avenue critique captures. Pixel heuristics gate sidewalk-scale regressions (giant signs, lavender lamp columns, blue facade modules on the curb, unlit black road boxes).

Reference composition (not committed; CC BY-SA): Michael Barera, *Austin August 2019* Congress Avenue photographs on Wikimedia Commons. Compare stills by eye to those frames for sky, curb, canopy, and limestone color — the harness does **not** pixel-diff against photographs.

## How to run

```sh
npm install
npx playwright install chromium   # once per machine
npm run build
npm run preview                   # serves http://127.0.0.1:4173
```

In another terminal:

```sh
npm run stills
# equivalent:
# SIM_URL=http://127.0.0.1:4173 node tests/still-regression.mjs
```

Against a live Vite dev server:

```sh
SIM_URL=http://127.0.0.1:5173 npm run stills
```

### Environment

| Variable | Default | Meaning |
| --- | --- | --- |
| `SIM_URL` | `http://127.0.0.1:4173` | App origin (no query string) |
| `STILLS_DIR` | `output/stills` | PNG + JSON output directory (gitignored under `output/`) |
| `STILLS_PRESETS` | `medium,high` | Comma-separated forced presets |

The page is opened as `?preset=<name>&force=1&webgpu=0` so SwiftShader / soft-GL does not clamp the label to Low and WebGPU init cannot hang the boot shell. Pass `webgpu` in `SIM_URL` yourself if you intentionally want to exercise the WebGPU path.

### Sample outputs

After a successful run:

```
output/stills/medium-walk.png
output/stills/medium-chase.png
output/stills/high-walk.png
output/stills/high-chase.png
output/stills/report.json
output/stills/manifest.json
```

`report.json` includes gate thresholds, per-view metrics, camera gap, and WebGL console errors. Exit code is `0` only when every still clears the gates.

Unit coverage for the heuristics (no browser):

```sh
node --experimental-strip-types --test tests/still-heuristics.test.mjs
```

(`npm test` includes this file via `tests/*.test.mjs`.)

Related: `tests/graphics-stills.mjs` captures High/Ultra vehicle street + cabin frames for lighting debug; it is **not** the visual PR gate.

## What gates visual PRs

Any PR that changes street props, Kenney/Poly Haven instancing, facade modules, road materials, lamps/signs, or quality-preset visuals should:

1. Keep `npm test` and `npm run build` green.
2. Run `npm run stills` against a local preview and leave the PNGs / `report.json` for reviewers (attach or link; do not commit `output/`).
3. Clear every harness gate below on **Medium** and **High** for both **walk** and **chase**.
4. Spot-check stills against the Barera Congress framing: no sidewalk-scale props, cab readable in chase, masonry not a blue/lavender shaft.

### Gate list (see `tests/still-heuristics.mjs`)

| Gate | Failure means | Historical bug |
| --- | --- | --- |
| Mean luma ≥ 45 | Empty / black canvas | Soft-GL present failure |
| Lavender vertical run ≤ 100 px | Tall purple/magenta shaft | Kenney lamp int16 bake → ~24 m column |
| Compact orange blob (count + density) | Giant billboard sign in upper-right | Stop/warning sign quantization |
| Blue sidewalk pixels ≤ 1800 | Saturated blue curb pillar | Poly Haven facade module on sidewalk |
| Dark road share ≤ 3.5% (luma &lt; 18) | Black rectangles on asphalt | Unlit road-wear boxes (chase samples side lanes, not the cab) |

Thresholds track the fixed rows in [CRITIQUE.md](CRITIQUE.md) (rounds 3–5). Tighten them when a real GPU baseline is recorded; do not loosen them to land a visual change.

### Not gated here (still required for ride work)

- `node tests/ride-flow.mjs` and `node tests/experience.mjs` for boarding / phone / mobile layout.
- Frame-time / Auto quality thrash (see `scripts/perf-baseline.mjs`).
- Ultra SSR cabin frames (often unfinished on SwiftShader; not a Medium/High gate).

## Capture notes

- Viewport **1440×900**, `deviceScaleFactor: 1`, headless Chromium + SwiftShader.
- `__cybercabPause` + `preserveDrawingBuffer` so stills read from the drawing buffer (page screenshots of a paused canvas are black).
- Phone is toggled off (`P`) so the street fills the frame like the critique stills.
- Walk is the explore eye; chase is the `C` camera on the curb cab (`cameraGap` must stay ~5.5–18 m).
