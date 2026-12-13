import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  GRAPHICS_KEY, PRESET_GRAPHICS, QUALITY_ORDER, adaptQuality, autoQualityPreset, emptyAdaptState, forcedQuality,
  graphicsFor, hdriFileFor, parseGraphicsStore, resolvedQuality, showContactDisc, skyModeFromSearch, streetBudget,
  textureResolution, webgpuQueryPreference,
} from '../src/logic.ts';
import {
  raceWithTimeout, resolveWebgpuRequest, webgpuApiAvailable, webgpuEligible, WEBGPU_INIT_TIMEOUT_MS,
} from '../src/gpu.ts';

test('a forced preset query bypasses the software-GL lock', () => {
  assert.equal(forcedQuality(''), null);
  assert.equal(forcedQuality('?preset=ultra'), null);
  assert.equal(forcedQuality('?force=1&preset=cinema'), null);
  assert.equal(forcedQuality('?preset=ultra&force=1'), 'ultra');
  assert.equal(forcedQuality('preset=high&force=1'), 'high');
});

test('Auto picks a hardware-aware preset and never starts software GL above Low', () => {
  assert.equal(autoQualityPreset({ software: true, coarse: false }), 'low');
  assert.equal(autoQualityPreset({ software: false, coarse: true, deviceMemory: 4 }), 'low');
  assert.equal(autoQualityPreset({ software: false, coarse: false, gpu: 'NVIDIA GeForce RTX 4070', deviceMemory: 16, cores: 12 }), 'ultra');
  assert.equal(autoQualityPreset({ software: false, coarse: false, gpu: 'Intel Iris', deviceMemory: 8, cores: 4 }), 'medium');
  assert.equal(resolvedQuality('high', { software: false, coarse: false }), 'high');
  assert.equal(resolvedQuality('auto', { software: true, coarse: false }), 'low');
});

test('adaptQuality steps down on slow frames and up on sustained fast frames', () => {
  let state = emptyAdaptState();
  let current = /** @type {const} */ ('high');
  let changed = /** @type {'up'|'down'|null} */ (null);
  for (let i = 0; i < 2; i++) {
    const next = adaptQuality(current, 0.03, state);
    current = next.preset;
    state = next.state;
    changed = next.changed;
  }
  assert.equal(current, 'medium');
  assert.equal(changed, 'down');
  current = 'medium';
  state = emptyAdaptState();
  for (let i = 0; i < 4; i++) {
    const next = adaptQuality(current, 0.01, state);
    current = next.preset;
    state = next.state;
    changed = next.changed;
  }
  assert.equal(current, 'high');
  assert.equal(changed, 'up');
  const cooled = adaptQuality('high', 0.03, { slowWindows: 0, fastWindows: 0, cooldown: 2 });
  assert.equal(cooled.preset, 'high');
  assert.equal(cooled.changed, null);
});

test('graphics store and preset toggles stay valid', () => {
  assert.equal(parseGraphicsStore(null), null);
  assert.equal(parseGraphicsStore('nope'), null);
  const saved = parseGraphicsStore(JSON.stringify({
    v: 1, mode: 'auto', overrides: { shadows: false, aa: false, post: true, reflections: 'probe' }, webgpu: true,
  }));
  assert.equal(saved.mode, 'auto');
  assert.equal(saved.overrides.shadows, false);
  assert.equal(saved.overrides.reflections, 'probe');
  assert.equal(saved.webgpu, true);
  const merged = graphicsFor('low', { shadows: true });
  assert.equal(merged.shadows, true);
  assert.equal(PRESET_GRAPHICS.low.shadows, false);
  assert.equal(PRESET_GRAPHICS.high.reflections, 'probe');
  assert.equal(PRESET_GRAPHICS.ultra.reflections, 'ssr');
  assert.equal(PRESET_GRAPHICS.low.cascades, 0);
  assert.ok(PRESET_GRAPHICS.high.cascades >= 3);
  assert.equal(showContactDisc(false), true);
  assert.equal(showContactDisc(true), false);
  assert.deepEqual(QUALITY_ORDER, ['low', 'medium', 'high', 'ultra']);
  assert.equal(GRAPHICS_KEY, 'cybercab-graphics');
});

test('WebGPU auto-requests on any tier when API is available; force-off preserved', () => {
  assert.equal(webgpuQueryPreference(''), null);
  assert.equal(webgpuQueryPreference('?webgpu=1'), true);
  assert.equal(webgpuQueryPreference('?webgpu=0'), false);
  assert.equal(webgpuQueryPreference('webgpu=true&preset=high'), true);
  assert.equal(resolveWebgpuRequest(null, undefined), true);
  assert.equal(resolveWebgpuRequest(null, true), true);
  assert.equal(resolveWebgpuRequest(null, false), false);
  assert.equal(resolveWebgpuRequest(false, true), false);
  assert.equal(resolveWebgpuRequest(true, false), true);
  assert.equal(webgpuEligible({ requested: true, apiAvailable: true }), true);
  assert.equal(webgpuEligible({
    requested: true, coarse: true, software: true, quality: 'low', apiAvailable: true,
  }), true);
  assert.equal(webgpuEligible({
    requested: true, coarse: false, software: false, quality: 'medium', apiAvailable: true,
  }), true);
  assert.equal(webgpuEligible({ requested: false, apiAvailable: true }), false);
  assert.equal(webgpuEligible({ requested: true, apiAvailable: false }), false);
  assert.equal(webgpuApiAvailable({}), false);
  assert.equal(webgpuApiAvailable({ gpu: {} }), true);
  assert.ok(WEBGPU_INIT_TIMEOUT_MS >= 3000 && WEBGPU_INIT_TIMEOUT_MS <= 20000);
});

test('raceWithTimeout resolves fast work and rejects hung WebGPU-style inits', async () => {
  assert.equal(await raceWithTimeout(Promise.resolve(42), 50, 'fast'), 42);
  await assert.rejects(
    () => raceWithTimeout(new Promise(() => {}), 30, 'WebGPURenderer.init'),
    /WebGPURenderer\.init timed out after 30ms/,
  );
});

test('low street budget is lighter than ultra', () => {
  const low = streetBudget('low');
  const medium = streetBudget('medium');
  const high = streetBudget('high');
  const ultra = streetBudget('ultra');
  assert.ok(low.movingCars < ultra.movingCars);
  assert.ok(low.peds < high.peds);
  assert.ok(high.peds < ultra.peds);
  assert.equal(high.peds, 18);
  assert.equal(ultra.peds, 22);
  assert.equal(low.scans, false);
  assert.equal(ultra.scans, true);
  assert.ok(high.propNear > 0);
  assert.ok(ultra.propNear >= high.propNear);
  assert.ok(ultra.furnitureNearCap > high.furnitureNearCap);
  assert.equal(low.furnitureNearCap, 0);
  assert.equal(low.facadeModules, 0);
  assert.equal(low.facadeScans, 0);
  assert.ok(medium.facadeModules > 0);
  assert.equal(medium.facadeScans, 0);
  assert.ok(high.facadeScans > 0);
  assert.ok(high.fireEscapes > 0);
  assert.ok(ultra.facadeScans >= high.facadeScans);
});

test('textureResolution maps Low→1K and Medium+→2K', () => {
  assert.equal(textureResolution('low'), '1k');
  assert.equal(textureResolution('high'), '2k');
  assert.equal(PRESET_GRAPHICS.low.textures, 'low');
  assert.equal(PRESET_GRAPHICS.medium.textures, 'high');
  assert.equal(PRESET_GRAPHICS.high.textures, 'high');
  assert.equal(PRESET_GRAPHICS.ultra.textures, 'high');
});

test('bundled street models and licenses are recorded', () => {
  const md = fs.readFileSync(new URL('../docs/ASSETS.md', import.meta.url), 'utf8');
  assert.match(md, /kenney.nl\/assets\/car-kit/i);
  assert.match(md, /CC0/);
  assert.match(md, /Mixamo/);
  assert.match(md, /polyhaven.com\/a\/fire_hydrant/);
  assert.match(md, /people\/aj\.glb/);
  assert.match(md, /people\/brunette\.glb/);
  assert.match(md, /never placed on the sidewalk/i);
  assert.match(md, /polyhaven.com\/a\/asphalt_02/);
  assert.match(md, /polyhaven.com\/a\/yellow_stone_wall/);
  assert.match(md, /ambientcg.com\/view\?id=Bricks051/);
  assert.match(md, /1K.*2K|2K.*1K/s);
  for (const file of [
    'public/models/cars/sedan.glb',
    'public/models/cars/suv.glb',
    'public/models/people/soldier.glb',
    'public/models/people/xbot.glb',
    'public/models/props/tree-large.glb',
    'public/models/props/lamp.glb',
    'public/models/props/bench.glb',
    'public/models/props/live-oak-high.glb',
    'public/models/props/live-oak-mid.glb',
    'public/models/props/live-oak-impostor.glb',
    'public/models/props/facade-apartments.glb',
    'public/models/props/fire-escape.glb',
    'public/textures/asphalt_diff_1k.jpg',
    'public/textures/asphalt_diff_2k.jpg',
    'public/textures/facades/brick-color-1k.webp',
    'public/textures/facades/brick-color-2k.webp',
    'public/textures/facades/stone-color-1k.webp',
    'public/textures/facades/stone-color-2k.webp',
  ]) {
    assert.ok(fs.existsSync(new URL(`../${file}`, import.meta.url)), file);
  }
  assert.match(md, /live-oak-high\.glb/);
  assert.match(md, /bake_oak/);
  assert.match(md, /propNear/);
  assert.match(md, /modular_urban_apartments_facade/);
  assert.match(md, /Landmark LODs/);
  assert.ok(fs.existsSync(new URL('../src/landmarks.ts', import.meta.url)));
  assert.ok(fs.existsSync(new URL('../src/facades.ts', import.meta.url)));
  const highOak = fs.statSync(new URL('../public/models/props/live-oak-high.glb', import.meta.url)).size;
  const midOak = fs.statSync(new URL('../public/models/props/live-oak-mid.glb', import.meta.url)).size;
  const impostorOak = fs.statSync(new URL('../public/models/props/live-oak-impostor.glb', import.meta.url)).size;
  assert.ok(highOak <= 120_000, `high oak ${highOak}`);
  assert.ok(midOak <= 60_000, `mid oak ${midOak}`);
  assert.ok(impostorOak <= 20_000, `impostor oak ${impostorOak}`);
  const facadeBytes = fs.statSync(new URL('../public/models/props/facade-apartments.glb', import.meta.url)).size;
  const escapeBytes = fs.statSync(new URL('../public/models/props/fire-escape.glb', import.meta.url)).size;
  assert.ok(facadeBytes < 1_500_000, 'facade LOD should stay under ~1.5 MB');
  assert.ok(escapeBytes < 500_000, 'fire-escape LOD should stay under ~500 KB');
  const vehicle = fs.readFileSync(new URL('../src/vehicle.ts', import.meta.url), 'utf8');
  assert.match(vehicle, /models\/cybercab\.glb/);
  assert.doesNotMatch(vehicle, /createStreetAssets/);
  assert.match(vehicle, /setContactDisc/);
  const main = fs.readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  assert.match(main, /setContactDisc\(showContactDisc\(graphics\.shadows\)\)/);
  assert.match(main, /createRenderPipeline/);
  assert.match(main, /webgpuQueryPreference/);
  const lighting = fs.readFileSync(new URL('../src/lighting.ts', import.meta.url), 'utf8');
  assert.match(lighting, /mat\.envMap = map/);
  assert.doesNotMatch(lighting, /if \(map\) mat\.envMap = map/);
  assert.match(lighting, /backend === 'webgl'/);
  const assets = fs.readFileSync(new URL('../src/assets.ts', import.meta.url), 'utf8');
  assert.match(assets, /geo\.applyMatrix4\(obj\.matrixWorld\)/);
  assert.match(assets, /orientPedestrianUpright/);
  assert.match(assets, /mixer\.update\(0\.35\)/);
  assert.match(assets, /people\/michelle\.glb/);
  assert.match(assets, /people\/aj\.glb/);
  assert.match(assets, /people\/claire\.glb/);
  assert.match(assets, /people\/big-vegas\.glb/);
  assert.match(assets, /people\/brunette\.glb/);
  // Traffic GLBs are authored +Z-nose; flip to −Z to match Cybercab / route heading.
  assert.match(assets, /model\.rotation\.y = Math\.PI/);
  assert.doesNotMatch(assets, /lod-far/);
  assert.match(assets, /\^wheel\(-rim\)\?/);
  assert.match(main, /lookTargetSmoothed/);
  assert.match(main, /dampAngle/);
  assert.match(main, /chaseOffsetSmoothed/);
  // PEOPLE spawn list must stay civilian-only (soldier/xbot are credit/clip only).
  const peopleBlock = assets.slice(assets.indexOf('const PEOPLE = ['), assets.indexOf('] as const;', assets.indexOf('const PEOPLE = [')));
  assert.doesNotMatch(peopleBlock, /soldier\.glb/);
  assert.doesNotMatch(peopleBlock, /xbot\.glb/);
  const vehicleSrc = fs.readFileSync(new URL('../src/vehicle.ts', import.meta.url), 'utf8');
  assert.match(vehicleSrc, /mountCabinCenterScreen/);
  assert.match(vehicleSrc, /cabin-center-screen/);
  for (const file of [
    'public/models/people/michelle.glb',
    'public/models/people/civilian.glb',
    'public/models/people/aj.glb',
    'public/models/people/claire.glb',
    'public/models/people/big-vegas.glb',
    'public/models/people/brunette.glb',
  ]) {
    assert.ok(fs.existsSync(new URL(`../${file}`, import.meta.url)), file);
  }
  assert.ok(fs.existsSync(new URL('../public/textures/kloofendal_overcast_puresky_1k.hdr', import.meta.url)));
  assert.ok(fs.existsSync(new URL('../public/textures/kloofendal_overcast_puresky_2k.hdr', import.meta.url)));
  assert.ok(fs.existsSync(new URL('../public/textures/evening_road_01_puresky_1k.hdr', import.meta.url)));
  assert.match(md, /kloofendal_overcast_puresky_2k/);
  assert.match(md, /sky=evening/);
  assert.ok(fs.existsSync(new URL('../docs/WEBGPU.md', import.meta.url)));
  const pipeline = fs.readFileSync(new URL('../src/pipeline.ts', import.meta.url), 'utf8');
  assert.match(pipeline, /WebGPURenderer/);
  assert.match(pipeline, /createWebGpuPost/);
});

test('sky mode and HDRI file pick Low 1K vs Medium+ 2K and evening', () => {
  assert.equal(skyModeFromSearch(''), 'day');
  assert.equal(skyModeFromSearch('?sky=evening'), 'evening');
  assert.equal(skyModeFromSearch('?sky=golden&preset=high'), 'evening');
  assert.equal(hdriFileFor('low', 'day'), 'kloofendal_overcast_puresky_1k.hdr');
  assert.equal(hdriFileFor('high', 'day'), 'kloofendal_overcast_puresky_2k.hdr');
  assert.equal(hdriFileFor('ultra', 'evening'), 'evening_road_01_puresky_1k.hdr');
});

test('High reflections stay probe while lighting adds ground SSR; Ultra keeps paint SSR', () => {
  assert.equal(PRESET_GRAPHICS.high.reflections, 'probe');
  assert.equal(PRESET_GRAPHICS.ultra.reflections, 'ssr');
  const lightingSrc = fs.readFileSync(new URL('../src/lighting.ts', import.meta.url), 'utf8');
  assert.match(lightingSrc, /ReflectorForSSRPass/);
  assert.match(lightingSrc, /WetRoadReflector|wantGround/);
  const world = fs.readFileSync(new URL('../src/world.ts', import.meta.url), 'utf8');
  assert.match(world, /setRoadFidelity/);
  assert.match(world, /road-wear|wearPatch/);
});
