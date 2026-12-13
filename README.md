# Austin Cybercab Simulator

An independent, browser-based Three.js concept simulator set in downtown Austin. Explore a procedural city scene, request a simulated Cybercab, board it, and ride a short stretch of Congress Avenue from 2nd Street to 7th Street.

This is an interactive visual concept, not a Tesla product, a live Robotaxi client, a real booking, or an autonomous-driving system. It makes no live claims about Tesla fares, wait times, availability, service boundaries, or assigned vehicles. See [Sources & accuracy](public/docs.html) for the source notes and fuller limitations.

## Screenshots

![Explore at 1280x800](docs/screenshots/explore-1280.png)

![After Confirm at 1280x800](docs/screenshots/dispatch-1280.png)

![Explore at 390x844](docs/screenshots/explore-390.png)

![After Confirm at 390x844](docs/screenshots/dispatch-390.png)

## Live site

The published build is at [https://aditano.github.io/austin-cybercab-sim/](https://aditano.github.io/austin-cybercab-sim/).

A push to `main` runs [`.github/workflows/ci.yml`](.github/workflows/ci.yml), which deploys the tested Linux build to GitHub Pages after the platform matrix and Chromium ride pass.

## Architecture

- `src/motion.ts` handles walking anchors and curb approaches. `src/ride-map.ts` draws the route and tracks the cab.
- `src/main.ts` owns the ride phases, cameras, HUD, and phone UI.
- `src/world.ts` builds the downtown mesh from the bundled OSM extract in `public/data/austin.json`.
- `src/life.ts` drives traffic, signals, and sidewalk people.
- `src/assets.ts` loads Kenney, Mixamo, and Poly Haven street models, then retargets Walk/Idle clips onto the civilian rig.
- `src/vehicle.ts` builds the Cybercab runtime (doors, wheels, lights, cabin interior) plus simple fallback people and cars.
- `src/lighting.ts` and `src/logic.ts` handle quality presets, graphics adaptation, and ride rules.
- `public/models/` holds the meshopt Cybercab glTF and third-party street assets documented in [docs/ASSETS.md](docs/ASSETS.md).

## Run locally

Requirements: Node.js 22 or later with npm, and a modern browser with WebGL 2 support. WebGPU is used automatically when `navigator.gpu` is available (WebGL fallback otherwise); see [docs/WEBGPU.md](docs/WEBGPU.md).

```sh
npm install
npm run dev
```

Open the local URL printed by Vite (usually `http://localhost:5173`). To make and preview a production build:

```sh
npm run build
npm run preview
```

The app runs in the browser on Windows, macOS, and Linux when the browser and graphics hardware support WebGL 2. This repository does not provide native desktop binaries. Google Fonts are requested online for DM Sans and Manrope. System sans-serif fallbacks keep the interface usable if those fonts cannot be reached. Map data is bundled, so it does not require a map API at runtime.

## Controls and ride flow

- A loading screen stays up while the map, city, and vehicle come in.
- Drag on the 3D view to look around. On a phone, **Walk the block** reveals a thumbstick. Drag the scene to look.
- Use **W A S D** to walk along the avenue. Walking stays in a band beside the cab lane so the camera does not enter buildings.
- Press **P** to show or hide the request phone, or use the on-screen **Phone** button. **F** toggles fullscreen. **P** is ignored while the cab is moving. The phone returns at arrival.
- Use the top-right graphics button to open Low, Medium, High, Ultra, or Auto. Auto is the default: it picks a preset from this device, then eases up or down from measured frame time. Touch screens and software renderers stay on Low. Low uses lighter street models (Kenney props, fewer cars and people). High and Ultra swap nearby furniture for Poly Haven scans, cascade shadows, and reflection probes. Ultra can add screen-space reflections. WebGPU turns on automatically when the browser supports it on any preset; use `?webgpu=0` or uncheck WebGPU in settings to force WebGL. Your choice is saved in this browser.
- On the phone, pick a destination. Places outside the sim downtown ring disable Confirm. Confirm a ride, match the violet Megalamp and plate, and choose **Open doors** when the cab has stopped. **Cancel ride** is available at the curb as well as during dispatch.
- In the cabin, choose **Fasten seatbelt**, then **Start Ride** after the doors close. During the ride, adjust the cabin temperature, toggle the generated ambient tone, or pause and resume the trip. Refreshing keeps the in-progress trip in this tab.
- At the destination, exit and choose **Take another ride** to repeat the experience.

The request, pickup, ride timing, estimated time, fare-like UI, cabin functions, and trip completion are all simulated locally. They do not contact Tesla or emergency services. The phone map renders the bundled OSM geography and route. The interface is an original approximation, not a Tesla app screenshot.

## Scope and accuracy

The scene uses Three.js with a meshopt-compressed Cybercab glTF, licensed Kenney / Mixamo / Poly Haven street assets, Poly Haven CC0 textures, image-based lighting, cascade shadows, and post-processing. It is not photogrammetry, a surveyed digital twin, or an Unreal Engine scene. Building shapes and heights are incomplete approximations. The Cybercab is a photo-fit Blender model built by `tools/cybercab/build.py`, with baked paint/AO/tire/cabin PBR maps (see `tools/cybercab/bake_pbr.mjs`), clearcoat paint, thin glass (no transmission), and tires. Doors, wheels, and the light bar follow the ride. It is not manufacturer CAD. Traffic cars, people, and street furniture are third-party CC0/CC-BY models documented in [docs/ASSETS.md](docs/ASSETS.md). The cabin and phone use original artwork.

The bundled OpenStreetMap extract covers a compact downtown area around Congress Avenue, from the South Congress riverfront through northern downtown, and includes nearby streets, building footprints, and Lady Bird Lake shoreline. Only Congress & 7th can be confirmed. The airport is inside the illustrative service area but has no modeled route. Round Rock is outside the area. The simulated trip runs from Congress & 2nd to Congress & 7th and stays north of the lake. It does not cross the lake or model an Austin-wide route. OSM data is an input to the scene, not a live map feed or a Tesla service-area boundary. See [docs/RESEARCH.md](docs/RESEARCH.md) for source, extraction, and height-estimation details.

## Asset credits

The Cybercab glTF in `public/models/cybercab.glb` is built by `tools/cybercab/build.py` (Blender 5.2) from the parametric body in `tools/cybercab/surface.py`, then meshopt-compressed. Node names, the `door_open` clip, and the light segments are documented in [tools/cybercab/MODEL_NOTES.md](tools/cybercab/MODEL_NOTES.md). It is not manufacturer CAD and not a factory scan. A CC BY 4.0 Sketchfab scan by [Grass Grass Grass (@zwir3kk)](https://sketchfab.com/3d-models/tesla-cybercab-3d-model-45c25fd8442b45129e47be2e66449ca3) exists, but the download API requires a Sketchfab login, so that file is not bundled.

## Street models

See [docs/ASSETS.md](docs/ASSETS.md) for source URLs and licenses for traffic cars (original mid-poly library on Medium+; light loft bodies on Low; Kenney Car Kit kept on disk), walking people (Mixamo + Ready Player Me civilians; soldier/X Bot clips only), and street props (Kenney City Kit + Poly Haven CC0). The Cybercab glTF is original to this repo and is not replaced by those kits.

Environment images are [CC0](https://polyhaven.com/license) from [Poly Haven](https://polyhaven.com/):

- [Evening Road 01 (Pure Sky)](https://polyhaven.com/a/evening_road_01_puresky) HDRI by Sergej Majboroda and Jarod Guest
- [Asphalt 02](https://polyhaven.com/a/asphalt_02) by Rob Tuytel (1K + 2K; Low vs Medium+)
- [Yellow Stone Wall](https://polyhaven.com/a/yellow_stone_wall) limestone facades (1K + 2K)
- [Bricks051](https://ambientcg.com/view?id=Bricks051) brick facades (ambientCG, CC0, 1K + 2K)
- [Concrete Floor Worn 001](https://polyhaven.com/a/concrete_floor_worn_001) by Dimitrios Savva and Rico Cilliers
- [Concrete Wall 008](https://polyhaven.com/a/concrete_wall_008) by Charlotte Baglioni and Dario Barresi
- [Bark Brown 02](https://polyhaven.com/a/bark_brown_02) by Rob Tuytel
- [Tree Small 02](https://polyhaven.com/a/tree_small_02) leaf atlas by Rico Cilliers

## Map attribution

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under the [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/). The adapted map database in `public/data/austin.json` remains under ODbL. Preserve its attribution and source metadata when redistributing it. The application's code license does not replace the map-data license.

## License

Copyright 2026 Anthony DiTano.

This project is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. The license identifier is `GPL-3.0-or-later`. The full text is in [LICENSE](LICENSE).

Third-party assets documented in [docs/ASSETS.md](docs/ASSETS.md) keep their own licenses. That file covers the Kenney, Mixamo, and Poly Haven models. The OpenStreetMap extract described above stays under the Open Database License.

## Project commands

- `npm run dev` starts the Vite development server.
- `npm run build` type-checks with TypeScript and creates the production bundle in `dist/`.
- `npm run preview` serves the production bundle locally.
- `npm test` runs the repository's Node test suite.
- `npm run stills` captures forced Medium/High walk+chase stills and runs visual gates ([docs/STILLS.md](docs/STILLS.md)).
- `node tests/experience.mjs` checks session recovery, touch controls, and reduced motion against the running app.

## Validation

`npm test` checks geographic coordinates, graphics helpers, and still-heuristic gates, and verifies that route vertices belong to the OSM Congress Avenue data. For the interactive journey, start the app and run `node tests/ride-flow.mjs` (install Chromium with `npx playwright install chromium` first if necessary). Set `SIM_URL` to test a production preview instead. Screenshots are written to ignored `output/validation/`.

The browser test covers request cancellation, pickup, boarding, seatbelt gating, climate, media, pause/resume, arrival, exit, replay, phone visibility, and a small-screen render. CI builds and runs geographic checks on macOS, Linux, and Windows. Passing a build is not platform-specific GPU validation.

### Visual stills (Medium / High walk + chase)

PRs that change street props, materials, lamps/signs, facade modules, or quality presets should run the still regression harness and clear its sidewalk-scale gates:

```sh
npm run build && npm run preview
# other terminal:
npm run stills
```

Stills land in `output/stills/` (`medium-walk.png`, `medium-chase.png`, `high-walk.png`, `high-chase.png`, plus `report.json`). See [docs/STILLS.md](docs/STILLS.md) for gates, env vars, and how they relate to the Congress Avenue critique framing.


### Rendering performance

Run `npm run preview` after building. In a second terminal, use these commands on the target Mac to request each renderer with the same preset.

```sh
NATIVE_GPU=1 node scripts/perf-baseline.mjs 'http://127.0.0.1:4173/?preset=medium&force=1&webgpu=0' webgl
NATIVE_GPU=1 node scripts/perf-baseline.mjs 'http://127.0.0.1:4173/?preset=medium&force=1&webgpu=1' webgpu
```

Check the actual backend in `output/perf/` before comparing results. Chromium can fall back to WebGL. Without `NATIVE_GPU=1` the script forces software rendering. The step measurement includes UI and render submission.
