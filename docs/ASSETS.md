# Scene assets and licenses

The Cybercab glTF in `public/models/cybercab.glb` is original to this repo and is not listed here. Its paint/AO/tire/cabin maps are procedural originals from `tools/cybercab/gen_pbr_maps.py` (no third-party textures, no manufacturer CAD). Everything below is third-party, web-optimized (meshopt + WebP) into `public/models/`.

## Cars — mid-poly traffic library (original)

Authoring tool: `tools/traffic_cars_mid.py` (original to this repo).  
License: same as the repository ([GPL-3.0-or-later](https://www.gnu.org/licenses/gpl-3.0.html)); no third-party car mesh.

Meshopt-compressed GLBs in `public/models/cars/`:

| File | Role | Notes |
| --- | --- | --- |
| `mid-sedan.glb` | Sedan / taxi | `lod0` + `lod1` groups, dark cabin/seats/dash, clearcoat body |
| `mid-suv.glb` | SUV / luxury / police | Same LOD + interior pattern |
| `mid-hatch.glb` | Hatch / sports hatch | Same |
| `mid-van.glb` | Van | Same |
| `mid-pickup.glb` | Pickup | Bed rails + cabin interior |

Each file noses +Z. Mesh names stay `body`, `glass`, `wheel`, `wheel-rim`, `headlamp`, `taillight`, `interior`, `seat`, `trim` so `spawnCar` can recolor paint and spin wheels. Medium, High, and Ultra load this set and wrap `lod0`/`lod1` in a Three.js `LOD` (near ~22 m, hide past ~70 m). Low keeps the lighter loft bodies below.

No third-party car scan was small enough to ship with redistribution rights for this Pages build. Sketchfab downloads need a login. Poly Haven has no usable street sedan (catalog “car” hits are covered/junkyard props). Grab3D Cozy Vehicles (CC0) were evaluated; stylized opaque-glass bodies did not meet the dark-interior + chase-silhouette bar next to the photo-fit Cybercab.

## Cars — light loft bodies (Low preset)

Authoring tool: `tools/traffic_cars.py` (original).  
Files: `traffic-sedan.glb`, `traffic-suv.glb`, `traffic-hatch.glb`. Chamfered loft, clearcoat paint, no cabin LOD pack. Used on Low and as the fallback if a mid template is missing.

## Cars — Kenney Car Kit (CC0)

Source: [https://kenney.nl/assets/car-kit](https://kenney.nl/assets/car-kit)  
License: [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)  
Credit (optional): Kenney.nl

Bundled after meshopt compression: `sedan`, `sedan-sports`, `hatchback-sports`, `suv`, `suv-luxury`, `van`, `truck`, `taxi`, `police`.

These Kenney files stay in the repo for license continuity and are not spawned by the current traffic path.

## People — Mixamo + Ready Player Me civilians

Soldier Walk/Idle clips are retargeted onto every sidewalk person with **quaternion tracks only** (no position/scale), so Mixamo bind/unit mismatch does not explode the skin. Root motion is unused; `src/life.ts` translates walkers.

| File | Source | Spawned? | License |
| --- | --- | --- | --- |
| `people/soldier.glb` | [three.js r180 Soldier.glb](https://github.com/mrdoob/three.js/blob/r180/examples/models/gltf/Soldier.glb) (Mixamo “Vanguard”) | **No** — clip source only (Idle / Walk / Run). | Mixamo / Adobe. Usable in real-time apps per Mixamo terms. Credit: Mixamo. |
| `people/xbot.glb` | [three.js r180 Xbot.glb](https://github.com/mrdoob/three.js/blob/r180/examples/models/gltf/Xbot.glb) (Mixamo “X Bot”) | **No** — license record only. | Mixamo / Adobe. Credit: Mixamo. |
| `people/michelle.glb` | [three.js r180 Michelle.glb](https://github.com/mrdoob/three.js/blob/r180/examples/models/gltf/Michelle.glb) (Mixamo), meshopt + WebP | Yes | Mixamo / Adobe. Credit: Mixamo. |
| `people/aj.glb` | Mixamo “Aj”, web-optimized (meshopt + WebP) | Yes | Mixamo / Adobe. Credit: Mixamo. |
| `people/claire.glb` | Mixamo “Claire”, web-optimized (meshopt + WebP) | Yes | Mixamo / Adobe. Credit: Mixamo. |
| `people/big-vegas.glb` | Mixamo “Big Vegas”, web-optimized (meshopt + WebP) | Yes | Mixamo / Adobe. Credit: Mixamo. |
| `people/civilian.glb` | [three.js r180 readyplayer.me.glb](https://github.com/mrdoob/three.js/blob/r180/examples/models/gltf/readyplayer.me.glb) | Yes | Sample avatar shipped with the three.js examples. Credit: Ready Player Me. |
| `people/brunette.glb` | Ready Player Me full-body sample from [TalkingHead `avatars/brunette.glb`](https://github.com/met4citizen/TalkingHead/blob/main/avatars/brunette.glb), meshopt + WebP | Yes | Ready Player Me avatar terms. Credit: Ready Player Me. |

Sidewalk pedestrians are the six civilian meshes above (Aj, Big Vegas, Brunette, Civilian, Claire, Michelle), with a shirt tint. Soldier and X Bot are never placed on the sidewalk. Low preset still uses a single mesh variety; Medium+ rotates the full set. High/Ultra ped counts are raised modestly (18 / 22).

## Street props — Kenney City Kit (CC0)

Sources:

- Roads: [https://kenney.nl/assets/city-kit-roads](https://kenney.nl/assets/city-kit-roads)
- Suburban (trees, planter): [https://kenney.nl/assets/city-kit-suburban](https://kenney.nl/assets/city-kit-suburban)

License: [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Credit (optional): Kenney.nl

Files: `light-curved`, `light-square`, `dumpster`, `construction-cone`, `road-sign-stop`, `road-sign-street`, `road-sign-warning`, `traffic-light`, `traffic-light-hanging`, `electricity-pole`, `tree-large`, `tree-small`, `planter-kenney`.

Used on Low/Medium and as the far band on High/Ultra. High/Ultra swap **near-field** hydrants, benches, lamps, planters, and trash for Poly Haven scans inside `propNear` of the Congress hubs (~55 m High / ~70 m Ultra); Kenney lamps and planters stay beyond that. Hub sidewalks also seed denser bench/planter/hydrant/trash spots, capped by `furnitureNearCap` (28 High / 40 Ultra).

## Street props — Poly Haven (CC0)

License: [CC0](https://polyhaven.com/license). No login.

| File | Asset | URL |
| --- | --- | --- |
| `props/hydrant.glb` | Fire Hydrant | https://polyhaven.com/a/fire_hydrant |
| `props/lamp.glb` | Street Lamp 01 | https://polyhaven.com/a/street_lamp_01 |
| `props/bench.glb` | Painted Wooden Bench | https://polyhaven.com/a/painted_wooden_bench |
| `props/trash.glb` | Metal Trash Can | https://polyhaven.com/a/metal_trash_can |
| `props/planter.glb` | Planter Box 01 | https://polyhaven.com/a/planter_box_01 |

Poly Haven photogrammetry trees were measured again and still do not fit this page: island tree bins are 41–80 MB, fir and pine trees are 22–949 MB at 1K. Shrub scans are smaller and are not live oaks. Offline bake (`tools/bake_oak.py`) writes three live-oak LODs under `props/` (mesh-only; runtime binds Poly Haven bark + Tree Small 02 leaf atlas, tinted toward rgb(60, 85, 45)):

| File | Role | Size budget | Typical size |
| --- | --- | --- | --- |
| `props/live-oak-high.glb` | Near crown (High/Ultra) | ≤120 KB | ~30 KB |
| `props/live-oak-mid.glb` | Mid-range | ≤60 KB | ~14 KB |
| `props/live-oak-impostor.glb` | Far / crossed cards | ≤20 KB | ~4 KB |

Low keeps the procedural leaf-card crown in `liveOakGeometry`. High/Ultra enable a light vertex wind on leaf cards. Kenney cone trees are not placed.

| File | Asset | URL | Ship size |
| --- | --- | --- | --- |
| `props/facade-apartments.glb` | Modular Urban Apartments Facade (LOD: meshopt + 512 WebP) | https://polyhaven.com/a/modular_urban_apartments_facade | ~873 KB |
| `props/fire-escape.glb` | Modular Fire Escape (LOD: meshopt + 512 WebP) | https://polyhaven.com/a/modular_fire_escape | ~204 KB |
| `props/shrub.glb` | Shrub 01 (simplified; license record only, not spawned) | https://polyhaven.com/a/shrub_01 | ~2.7 MB |

Facade and fire-escape LODs are CC0. They load only on High/Ultra and attach to Congress Avenue hero **building faces** (not sidewalk free-standing props — that caused the earlier blue-column regressions). Medium places procedural limestone/brick/glass-curtain bay kits on the same hero frontages with zero scan bytes. Low skips both. Browser budgets cap placements via `streetBudget()` (`facadeModules` / `facadeScans` / `fireEscapes`). Moving traffic on Medium+ uses the mid-poly library above; Low keeps the lighter loft bodies. Sketchfab downloads require a login and were not used.

The phone wordmark is set in [Inter](https://fonts.google.com/specimen/Inter) (SIL Open Font License), a free stand-in. It is not Tesla’s Universal Sans, and no Tesla logo file is bundled.

## Textures and HDRI

All hero surface materials are **CC0** (Poly Haven / ambientCG only). Megascans / Fab-locked maps are not used and must not be committed.

### Quality presets → resolution

`PRESET_GRAPHICS` in `src/logic.ts` sets `textures: 'low' | 'high'`. `createWorld(..., graphics.textures)` loads the matching suffix via `textureResolution()`:

| Preset | `textures` | Map resolution | Typical device |
| --- | --- | --- | --- |
| Low | `low` | **1K** | Phone / software GL |
| Medium / High / Ultra | `high` | **2K** | Base MacBook and up |

Resolution is chosen once at boot from the active preset. Changing the graphics menu mid-session does not hot-swap map resolution (reload to apply).

### Hero surfaces (asphalt / brick / limestone)

Color and roughness maps use WebP where smaller. Normal maps retain their original JPEG encodings. Ship both 1K and 2K under the paths below.

| Role | Files | Source | License |
| --- | --- | --- | --- |
| Asphalt / road | `textures/asphalt_diff_{1k,2k}.jpg`, `asphalt_nor_{1k,2k}.jpg`, `asphalt_rough_{1k,2k}.jpg` | [Poly Haven Asphalt 02](https://polyhaven.com/a/asphalt_02) (Rob Tuytel) | CC0 |
| Brick facade | `textures/facades/brick-color-{1k,2k}.webp`, `brick-normal-{1k,2k}.jpg`, `brick-rough-{1k,2k}.webp` | [ambientCG Bricks051](https://ambientcg.com/view?id=Bricks051) | CC0 |
| Limestone / podium | `textures/facades/stone-color-{1k,2k}.webp`, `stone-normal-{1k,2k}.jpg`, `stone-rough-{1k,2k}.jpg` | [Poly Haven Yellow Stone Wall](https://polyhaven.com/a/yellow_stone_wall) | CC0 |

### Other textures

Poly Haven CC0: Kloofendal Overcast Pure Sky (1K Low / 2K Medium+), Kloofendal 48d Partly Cloudy Pure Sky (1K, on disk, not the default background), Evening Road 01 Pure Sky (1K, optional golden hour via `?sky=evening`), Concrete Floor Worn 001, Concrete Wall 008, Bark Brown 02, Tree Small 02 leaf atlas, Roof Tiles 14.

| File | Asset | Role |
| --- | --- | --- |
| `textures/kloofendal_overcast_puresky_1k.hdr` | [Kloofendal Overcast Pure Sky](https://polyhaven.com/a/kloofendal_overcast_puresky) | Day sky on **Low** (keeps boot cheap) |
| `textures/kloofendal_overcast_puresky_2k.hdr` | same | Day sky / IBL on **Medium+** |
| `textures/evening_road_01_puresky_1k.hdr` | [Evening Road 01 Pure Sky](https://polyhaven.com/a/evening_road_01_puresky) | Optional golden hour (`?sky=evening` or `?sky=golden`) |
| `textures/kloofendal_48d_partly_cloudy_puresky_1k.hdr` | [Kloofendal 48d Partly Cloudy](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky) | On disk; not selected by the loader |

The procedural sky shader stays in the scene only so the reflection probe can scale it; it is hidden so the HDRI is the visible background. ACES exposure, the grade pass, and sun elevation are tuned for Congress walk/chase stills. High/Ultra also enable a ground-aware wet-asphalt reflector (Ultra keeps paint SSR).  
[https://polyhaven.com/a/roof_tiles_14](https://polyhaven.com/a/roof_tiles_14)

ambientCG plaster (single resolution) plus unused facade color JPEGs. Masonry walls sample PBR maps with mipmaps and anisotropic filtering. Windows are cut in the shader so a photo of a whole facade is not tiled.

| File | Asset | URL |
| --- | --- | --- |
| `textures/facades/plaster-color.webp`, `plaster-normal.jpg`, `plaster-rough.webp` | Plaster007 | https://ambientcg.com/view?id=Plaster007 |
| `textures/facades/facade-a.jpg` | Facade001 (unused) | https://ambientcg.com/view?id=Facade001 |
| `textures/facades/facade-b.jpg` | Facade005 (unused) | https://ambientcg.com/view?id=Facade005 |
| `textures/facades/facade-c.jpg` | Facade007 (unused) | https://ambientcg.com/view?id=Facade007 |
| `textures/facades/facade-d.jpg` | Facade014 (unused) | https://ambientcg.com/view?id=Facade014 |

Street trees use the offline-baked live-oak LODs above on Medium+, with `liveOakGeometry` leaf cards on Low. The cards use `textures/leaves_diff.webp` and `textures/leaves_alpha.png` (Poly Haven Tree Small 02, CC0), tinted so the lit crown is near the photograph's green. Solid icosahedron clumps are not placed. Crowns within 11 m of the walk camera are not placed. Poly Haven facade and fire-escape LODs attach to Congress hero **building faces** only (not sidewalk free-standing props).

Unused facade JPEGs, the alternate cloudy sky and shrub are kept under `docs/archive/` outside the published site.

## Landmark LODs (original)

Texas State Capitol, Frost Bank Tower, The Independent, and The Austonian use hand-authored readable LODs in `src/landmarks.ts` (dome/colonnade, owl-sail crown, stacked slabs, cylindrical tip). They replace the earlier primitive skyline masses. Still geometric stand-ins — not photogrammetry or paid scans.

Road micro-detail uses the asphalt PBR maps with shader roughness/oil-sheen variation, lit lane/centerline clearcoat sheen, cast-iron-style manhole lids that receive shadows, and thin wear patches that sample the asphalt albedo/normal/roughness (no unlit black boxes). An ambientCG Asphalt Damage 001 overlay was tried earlier and still read as a dark rectangle, so that standalone decal is not shipped.

Kenney props that are instanced (the curved lamp on Medium, planters) have their node scale baked into the geometry first. Without that, the east-sidewalk lamp was a stretched column.

Kenney stop and warning signs are still in `public/models` but are not instanced. Their glTF positions are integer-quantized and became a giant octagon at street scale.

## Map

OpenStreetMap extract in `public/data/austin.json` remains ODbL. See README.
