# WebGPU (auto when available)

Whenever the browser exposes `navigator.gpu`, this build auto-requests Three.js `WebGPURenderer` on **any** device and quality tier (including touch / Low / Medium). WebGL remains the fallback when the API is missing, init fails, or the user forces WebGPU off.

## How it works

1. Use a browser with WebGPU (`chrome://gpu` / Firefox WebGPU, recent Chromium/Edge/Safari as available).
2. On first load with no stored force-off, WebGPU is requested automatically — no quality preset gate.
3. Confirm in the graphics panel: `Renderer: WebGPU · …`

### Force WebGL

- URL: `?webgpu=0` (also `false` / `off`)
- Graphics menu → uncheck **WebGPU** (reloads and stores the preference)
- Explicit on for a session: `?webgpu=1` (also `true` / `on`)

Preference is stored in `localStorage` key `cybercab-graphics` as `{ webgpu: true | false }` alongside the existing preset fields. Missing `webgpu` means auto-on.

## Post stack parity (Three r180)

| WebGL (`EffectComposer`) | WebGPU (TSL `PostProcessing`) | Notes |
| --- | --- | --- |
| `SSAOPass` | `ao` / `GTAONode` | Different algorithm and radius units — not pixel-identical |
| `UnrealBloomPass` | `bloom` / `BloomNode` | Strength / radius / threshold uniforms mapped approximately |
| `SMAAPass` | `smaa` / `SMAANode` | Same family; OK for stills |
| `SSRPass` (paint mesh `selects`) | `ssr` / `SSRNode` via MRT metalness/roughness | Whole-frame metal/rough, not the Ultra paint-only list |
| Custom grade `ShaderPass` | — | **Not ported** on WebGPU yet |
| Chase `BokehPass` | — | **Not ported** (`DepthOfFieldNode` exists in addons but is unwired) |

## Known limitations

- **Auto-on when `navigator.gpu` exists** — no High/Ultra or desktop-only eligibility gates. Force-off via `?webgpu=0` / stored `webgpu: false` / UI toggle.
- **CSM** (`three/addons/csm/CSM.js`) is WebGL-only in r180. WebGPU uses the single directional shadow map.
- **Local reflection probes** are skipped on WebGPU; HDRI `scene.environment` still drives IBL. Ultra reflections use TSL SSR instead of `SSRPass`.
- **`onBeforeCompile` world materials** (triplanar asphalt / window cutouts in `world.ts`) do not run under the WebGPU backend — expect flatter road/wall sampling until those shaders are ported to TSL/`NodeMaterial`.
- Switching the WebGPU checkbox **reloads** the page (renderer backend is fixed for the session).
- If `WebGPURenderer` falls back to its internal WebGL2 backend, this build **discards it** and uses classic `WebGLRenderer` + `EffectComposer` instead (so post passes keep working).
- `WebGPURenderer.init()` is capped (~8 s). Some Chromium configs expose `navigator.gpu` under SwiftShader / broken adapters and never settle — timeout falls back to WebGL so the boot shell is not stuck on “Fetching downtown”.
- Native WebGPU is **probed on a detached canvas** first. Three’s WebGPURenderer often falls back to an internal WebGL2 backend when no adapter exists; disposing that on `#scene` used to poison WebGL (`Context Lost` / null `precision`) and freeze boot. Only a confirmed native backend binds the visible canvas.
- Playwright harnesses (`npm run stills`, ride-flow, experience) force `?webgpu=0` unless the URL already sets `webgpu`, so CI stays on WebGL even when `navigator.gpu` exists.

## Validation checklist

- [ ] `npm test` green (logic + graphics store + ride-flow on WebGL).
- [ ] Desktop Chrome: default load (no `?webgpu=0`) shows `webgpu: true` from `render_game_to_text()` when the API is present.
- [ ] Low / Medium / touch devices with WebGPU still take the native path when init succeeds.
- [ ] Ultra WebGPU: bloom + GTAO + SMAA + SSR visible without console pipeline errors.
- [ ] `?webgpu=0` or unchecked UI → WebGL path; store keeps `webgpu: false`.
