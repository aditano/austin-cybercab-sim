# WebGPU opt-in (prototype)

Desktop **High / Ultra** can request Three.js `WebGPURenderer` instead of the default `WebGLRenderer`. WebGL remains the compatibility path and the default for Auto / Low / Medium / touch / software GL.

## How to enable

1. Use a desktop browser with WebGPU (`chrome://gpu` / Firefox WebGPU, recent Chromium/Edge/Safari Technology Preview as available).
2. Set graphics to **High** or **Ultra** (Auto that resolves to High/Ultra also qualifies at boot).
3. Opt in with either:
   - URL: `?webgpu=1` (add `&preset=high&force=1` or `&preset=ultra&force=1` when capturing stills)
   - Graphics menu → **WebGPU (desktop High/Ultra)** (reloads the page)
4. Confirm in the graphics panel: `Renderer: WebGPU · …`

Force WebGL for a session: `?webgpu=0`.

Preference is stored in `localStorage` key `cybercab-graphics` as `{ webgpu: true }` alongside the existing preset fields.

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

- **Opt-in only** — never the default ship path.
- **Desktop High/Ultra** — touch / coarse pointers and software GL stay on WebGL Low behavior.
- **CSM** (`three/addons/csm/CSM.js`) is WebGL-only in r180. WebGPU uses the single directional shadow map.
- **Local reflection probes** are skipped on WebGPU; HDRI `scene.environment` still drives IBL. Ultra reflections use TSL SSR instead of `SSRPass`.
- **`onBeforeCompile` world materials** (triplanar asphalt / window cutouts in `world.ts`) do not run under the WebGPU backend — expect flatter road/wall sampling until those shaders are ported to TSL/`NodeMaterial`.
- Switching the WebGPU checkbox **reloads** the page (renderer backend is fixed for the session).
- If `WebGPURenderer` falls back to its internal WebGL2 backend, this build **discards it** and uses classic `WebGLRenderer` + `EffectComposer` instead (so post passes keep working).
- Playwright / SwiftShader CI remains on WebGL.

## Validation checklist

- [ ] `npm test` green (logic + graphics store + ride-flow on WebGL).
- [ ] Desktop Chrome: `?webgpu=1&preset=high&force=1` shows `webgpu: true` from `render_game_to_text()`.
- [ ] Ultra WebGPU: bloom + GTAO + SMAA + SSR visible without console pipeline errors.
- [ ] `?webgpu=0` and no stored opt-in → WebGL path unchanged.
