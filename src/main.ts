import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { createWorld } from './world';
import { loadCybercab, type Cybercab } from './vehicle';
import { createCityLife } from './life';
import { createStreetAssets } from './assets';
import { createLighting } from './lighting';
import { createRenderPipeline } from './pipeline';
import { resolveWebgpuRequest, webgpuApiAvailable } from './gpu';
import {
  APPROACH_RUNWAY, AUSTIN_ROBOTAXI_GEOFENCE, CAPITOL, CONGRESS_ROUTE, CURB_PULL, GEOFENCE_NOTE, MEGALAMP,
  PICKUP, ROAD_Y, STOP_INSET, VEHICLE_LABEL, VEHICLE_PLATE, measurePath, pointInRing, project, samplePathInto,
} from './geo';
import {
  CABIN_EYE, CABIN_LOOK, DESTINATIONS, GRAPHICS_KEY, QUALITY_LABEL, adaptQuality, arrivalCopy, blockedSpeed, dampAngle, destinationById, doorTarget, gearLabel, keepDoorRequest, roadLevel, showContactDisc,
  emptyAdaptState, forcedQuality, graphicsFor, hdriFileFor, parseGraphicsStore, parseSnapshot, pixelRatioFor, resolvedQuality,
  skyModeFromSearch, stepDoor, togglePhone, webgpuQueryPreference, type GraphicsToggles, type Quality, type QualityMode, type RideSnapshot, type SkyMode,
} from './logic';
import './style.css';

type Phase = 'explore' | 'dispatch' | 'pickup' | 'boarded' | 'ride' | 'arrived' | 'exited' | 'complete';
type Cam = 'walk' | 'chase' | 'cabin';

const app = document.querySelector<HTMLDivElement>('#app')!;
app.innerHTML = `<canvas id="scene"></canvas><div class="vignette"></div>
<header><a class="brand" href="./"><span class="brand-icon">C</span> CYBERCAB <span class="brand-sub">UNOFFICIAL FAN SIM</span></a><div class="live"><i></i> AUSTIN, TX <span>CONGRESS AVENUE SIM</span></div><button id="settings" class="round" aria-label="Open graphics settings" aria-expanded="false">◈</button></header>
<div id="gfx-menu" class="gfx-menu" hidden>
  <p class="gfx-kicker">Graphics</p>
  <div class="gfx-modes">${['auto', 'low', 'medium', 'high', 'ultra'].map((mode) => `<button type="button" data-mode="${mode}">${mode === 'auto' ? 'Auto' : mode[0].toUpperCase() + mode.slice(1)}</button>`).join('')}</div>
  <p class="gfx-current" id="gfx-current"></p>
  <label class="gfx-toggle"><input type="checkbox" data-toggle="shadows"> Shadows</label>
  <label class="gfx-toggle"><input type="checkbox" data-toggle="aa"> Anti-aliasing</label>
  <label class="gfx-toggle"><input type="checkbox" data-toggle="post"> Post-process</label>
  <label class="gfx-toggle" id="gfx-webgpu-row" hidden><input type="checkbox" data-toggle="webgpu"> WebGPU</label>
  <p class="gfx-backend" id="gfx-backend"></p>
  <p class="gfx-note">Auto picks a preset from this device, then eases up or down from measured frame time. Low uses 1K surface maps and a 1K HDRI; Medium+ loads 2K asphalt, brick, and limestone. High adds wet-road reflections. Add <code>?sky=evening</code> for golden hour. WebGPU turns on automatically when the browser supports it; uncheck or use <code>?webgpu=0</code> to force WebGL (reloads).</p>
</div>
<aside class="chapter"><span class="eyebrow">CONGRESS AVENUE · AUSTIN</span><h1>Overcast light<br>on Congress.</h1><p>Unofficial fan recreation.<br>Not affiliated with Tesla.<br>Match the Megalamp, then ride.</p><div class="chapter-line"></div><span class="small-label">01 / CONFIRM YOUR RIDE</span></aside>
<div class="location"><span class="location-dot">⌖</span><div><b id="location-name">Congress & 2nd</b><span id="location-detail">DOWNTOWN · CAPITOL NORTH · LAKE SOUTH</span></div></div>
<div class="hud"><div class="speedo" role="status" aria-live="polite" aria-atomic="true" aria-label="Vehicle speed and gear"><b id="speed">00</b><small>MPH</small><span id="gear" aria-label="Gear">P</span></div></div>
<aside id="phone" class="phone"><div id="phone-map" class="phone-map"></div><div class="phone-top"><b class="js-clock">6:42</b><div class="island"></div><span>5G</span></div><p class="fan-strip">UNOFFICIAL FAN SIM · NOT AFFILIATED WITH TESLA</p><div class="sheet"><div class="sheet-handle"></div><div class="app-bar"><span class="avatar" aria-hidden="true"></span><div class="app-title"><b>ROBOTAXI</b><span class="fan-chip">FAN SIM</span></div><button id="alerts" type="button" class="bell" aria-label="Alerts"></button></div><div id="phone-body"></div><div id="phone-actions"></div></div><div class="home-bar"></div></aside>
<section id="cabin" class="cabin-panel" hidden></section>
<div id="toast" role="status"></div>
<footer><div class="controls"><span><kbd>DRAG</kbd> Look</span><span><kbd>W A S D</kbd> Walk</span><span><kbd>C</kbd> Camera</span><span><kbd>P</kbd> Phone</span><span><kbd>F</kbd> Fullscreen</span></div><div class="concept">UNOFFICIAL FAN SIM · NOT AFFILIATED WITH TESLA <span>·</span> <a href="https://www.openstreetmap.org/copyright" target="_blank">© OpenStreetMap</a><a href="./docs.html" target="_blank">Sources & accuracy ↗</a></div></footer>
<div class="ride-progress"><div id="progress-fill"></div></div>
<div id="stick" hidden aria-label="Walk joystick"><div id="nub"></div></div>
<button id="show-phone" type="button" hidden>Phone</button>
<div id="phase-status" class="sr-only" aria-live="polite"></div>`;

const coarsePointer = matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
const ios = /iPad|iPhone|iPod/i.test(navigator.userAgent);
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
if (coarsePointer) document.body.dataset.pointer = 'coarse';

let canvas = document.querySelector<HTMLCanvasElement>('#scene')!;
const skyMode: SkyMode = skyModeFromSearch(window.location.search);
const scene = new THREE.Scene();
scene.background = new THREE.Color(skyMode === 'evening' ? '#c4b39a' : '#d5dee6');
scene.fog = new THREE.FogExp2(skyMode === 'evening' ? '#b9a890' : '#c5ced6', skyMode === 'evening' ? 0.00062 : 0.00048);
const camera = new THREE.PerspectiveCamera(52, innerWidth / innerHeight, 0.15, 2800);

const sky = new Sky();
sky.scale.setScalar(45000);
sky.visible = false;
const su = sky.material.uniforms;
su.turbidity.value = skyMode === 'evening' ? 6.4 : 4.2;
su.rayleigh.value = skyMode === 'evening' ? 1.6 : 2.0;
su.mieCoefficient.value = skyMode === 'evening' ? 0.012 : 0.007;
su.mieDirectionalG.value = 0.82;
// Slightly lower sun for raking Congress light; evening drops further for golden hour.
const sunPosition = skyMode === 'evening'
  ? new THREE.Vector3(0.55, 0.28, 0.42)
  : new THREE.Vector3(0.38, 0.62, 0.28);
const sunOffset = sunPosition.clone().normalize().multiplyScalar(280);
su.sunPosition.value.copy(sunPosition);
scene.add(sky);
// HDRI load replaces the environment; skip the unused sky PMREM bake at boot.
scene.environmentIntensity = 0.95;

const storedGraphicsEarly = (() => {
  try { return parseGraphicsStore(localStorage.getItem(GRAPHICS_KEY)); } catch { return null; }
})();
const forcedPreset = forcedQuality(window.location.search);
const webgpuQuery = webgpuQueryPreference(window.location.search);
const webgpuRequested = resolveWebgpuRequest(webgpuQuery, storedGraphicsEarly?.webgpu);

const pipeline = await createRenderPipeline({
  canvas,
  scene,
  camera,
  ios,
  webgpuRequested,
  preserveDrawingBuffer: window.__cybercabPause === true,
  forcedPreset,
  skyMode,
});
canvas = pipeline.canvas;
const renderer = pipeline.renderer;
const renderBackend = pipeline.backend;
const softwareGl = pipeline.softwareGl;
const lockSoftware = pipeline.lockSoftware;
const pmrem = pipeline.pmrem;
const webglPost = pipeline.webglPost;
const webgpuPost = pipeline.webgpuPost;
const ssaoPass = webglPost?.ssaoPass ?? null;
const bloomPass = webglPost?.bloomPass ?? null;
const smaaPass = webglPost?.smaaPass ?? null;
const gradePass = webglPost?.gradePass ?? null;
const bokehPass = webglPost?.bokehPass ?? null;
const composer = webglPost?.composer ?? null;
let webgpuPreference = webgpuRequested;

scene.add(new THREE.HemisphereLight(skyMode === 'evening' ? '#e8d5b8' : '#d7e0e8', '#5c5954', skyMode === 'evening' ? 0.18 : 0.22));
const sun = new THREE.DirectionalLight(skyMode === 'evening' ? '#ffd2a0' : '#f4f2ec', skyMode === 'evening' ? 1.45 : 1.7);
sun.position.copy(sunOffset);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.camera.left = -46;
sun.shadow.camera.right = 46;
sun.shadow.camera.top = 46;
sun.shadow.camera.bottom = -46;
sun.shadow.camera.far = 700;
sun.shadow.bias = -0.00035;
sun.shadow.normalBias = 0.045;
sun.shadow.radius = 2.5;
scene.add(sun);
scene.add(sun.target);

let world!: ReturnType<typeof createWorld>;
let cab!: Cybercab;
let cabMounted = false;

const laneOffset = new THREE.Vector3(4.7, 0, 1.5);
const centerline = CONGRESS_ROUTE.map(([lon, lat]) => project(lon, lat).add(laneOffset));
const backDir = centerline[0].clone().sub(centerline[1]).normalize();
centerline.unshift(centerline[0].clone().addScaledVector(backDir, APPROACH_RUNWAY));
let route = centerline.map((p) => p.clone().setY(ROAD_Y));
let { cumulative, length: routeLength } = measurePath(route);
const sampleScratch = new THREE.Vector3();
const curbScratch = new THREE.Vector3();
const sample = (d: number) => samplePathInto(route, cumulative, d, sampleScratch);
function curbShift(d: number, meters = CURB_PULL) {
  const p = sample(d);
  return curbScratch.set(Math.cos(p.heading), 0, -Math.sin(p.heading)).multiplyScalar(meters);
}
const pickupDist = APPROACH_RUNWAY + STOP_INSET;
const dropoffDist = Math.max(pickupDist + 40, routeLength - STOP_INSET);
/** Start the approach close enough that the cab reads as nearby, not a block away. */
const stageDist = Math.max(8, pickupDist - 28);

const pickupPad = new THREE.Mesh(
  new THREE.RingGeometry(2.4, 3.3, 48),
  new THREE.MeshStandardMaterial({ color: 0xe6c25a, emissive: 0xc9a24a, emissiveIntensity: 0.35, roughness: 0.55, side: THREE.DoubleSide }),
);
pickupPad.rotation.x = -Math.PI / 2;
pickupPad.position.copy(sample(pickupDist).position).add(curbShift(pickupDist, CURB_PULL)).setY(ROAD_Y + 0.025);
scene.add(pickupPad);
const padGlow = new THREE.Mesh(
  new THREE.CircleGeometry(2.3, 32),
  new THREE.MeshBasicMaterial({ color: 0xffd56a, transparent: true, opacity: 0.12 }),
);
padGlow.rotation.x = -Math.PI / 2;
padGlow.position.copy(pickupPad.position);
scene.add(padGlow);

const life = createCityLife(scene, route, cumulative, routeLength);

async function restyleWorld() {
  const parked = await world.dress(assets, quality, { x: walk.x, z: walk.z });
  life.populate(assets, quality);
  lighting.hookObject(scene);
  const picks = [...life.objects(), ...parked];
  if (cabMounted) picks.unshift(cab.group);
  lighting.setSelects(picks);
}

const gpu = (() => {
  if (renderBackend === 'webgpu') return pipeline.gpuLabel;
  try {
    const gl = renderer.getContext();
    const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
    return debugInfo ? String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) || '') : pipeline.gpuLabel;
  } catch {
    return pipeline.gpuLabel;
  }
})();

const lighting = createLighting(renderer, scene, camera, sun, composer, sunOffset, sky, renderBackend);
const assets = createStreetAssets();

let phase: Phase = 'explore';
let belted = false;
let elapsed = 0;
let distance = stageDist;
let door = 0;
let temperature = 21;
let muted = false;
let phoneVisible = true;
let paused = false;
let speedMps = 0;
let cam: Cam = 'walk';
let mapOverview = true;
let doorRequested = false;
let clockMinutes = 18 * 60 + 42;
let clockShown = '6:42';
function clockLabel() {
  const wrapped = ((Math.floor(clockMinutes) % (24 * 60)) + 24 * 60) % (24 * 60);
  const hour24 = Math.floor(wrapped / 60);
  const minute = wrapped % 60;
  const hour = hour24 % 12 || 12;
  return `${hour}:${String(minute).padStart(2, '0')}`;
}
let hold = 0;
let curbState = 0;
let appliedCurb = 0;
let prevAppliedCurb = 0;
let destinationId = 'congress';
const storedGraphics = storedGraphicsEarly;
const hardware = {
  software: softwareGl,
  coarse: coarsePointer,
  gpu,
  deviceMemory: (navigator as Navigator & { deviceMemory?: number }).deviceMemory,
  cores: navigator.hardwareConcurrency,
  width: innerWidth,
  height: innerHeight,
  dpr: devicePixelRatio,
};
let qualityMode: QualityMode = forcedPreset ?? storedGraphics?.mode ?? 'auto';
let graphicsOverrides: Partial<GraphicsToggles> | undefined = storedGraphics?.overrides;
let quality: Quality = forcedPreset ?? (lockSoftware ? 'low' : resolvedQuality(qualityMode, hardware));
let graphics = graphicsFor(quality, graphicsOverrides);
// Hero surface maps (asphalt / brick / limestone) pick 1K vs 2K from the preset at boot.
world = createWorld(scene, (text) => setBoot(text, text.startsWith('Building') ? 55 : 35), graphics.textures);
let adaptState = emptyAdaptState();
let stickX = 0;
let stickY = 0;
let cabPhaseApplied: Phase | '' = '';
let hudProgress = -1;
let hudMph = -1;
let hudGear = '';
const hudProgressEl = document.querySelector<HTMLElement>('#progress-fill')!;
const hudSpeedEl = document.querySelector('#speed')!;
const hudGearEl = document.querySelector('#gear')!;
const RIDE_KEY = 'cybercab-ride';
const pickupAt = sample(pickupDist);
const pickup = { position: pickupAt.position.clone(), heading: pickupAt.heading };

let walk = pickup.position.clone().add(curbShift(pickupDist, 1.8));
walk.y = ROAD_Y + 1.62;
const capitolAim = project(CAPITOL.lon, CAPITOL.lat).sub(walk);
let lookYaw = Math.atan2(-capitolAim.x, -capitolAim.z);
let lookPitch = -0.11;
let orbitYaw = 0.58;
let orbitPitch = 0.12;
let last = performance.now();
const keys = new Set<string>();
const phone = document.querySelector<HTMLElement>('#phone')!;
const body = document.querySelector<HTMLElement>('#phone-body')!;
const phoneActions = document.querySelector<HTMLElement>('#phone-actions')!;
const phoneMap = document.querySelector<HTMLElement>('#phone-map')!;
const cabin = document.querySelector<HTMLElement>('#cabin')!;
function mapPoint(v: THREE.Vector3, overview = false) {
  if (overview) return [140 + v.x * 0.0078, 122 + v.z * 0.0078];
  return [140 + (v.x - 165) * 0.29, 122 + (v.z + 300) * 0.29];
}

let uiReady = false;

function geofencePath() {
  return AUSTIN_ROBOTAXI_GEOFENCE.map(([lon, lat], i) => {
    const [x, y] = mapPoint(project(lon, lat), true);
    return `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ') + 'Z';
}

/**
 * Phone/cabin maps stay lightweight: route + markers only.
 * Injecting ~1k OSM building/road paths (~300 KB SVG) on every renderUI froze
 * the main thread after boot on Mac/desktop (and mobile).
 */
function mapIsOverview() {
  // Explore/complete always use the city-scale frame; street zoom is opt-in via ⊕.
  if (phase === 'explore' || phase === 'complete') return true;
  return mapOverview;
}

function mapMarkup(progress = 0) {
  const overview = mapIsOverview();
  const line = route.map((v, i) => {
    const [x, y] = mapPoint(v, overview);
    return `${i ? 'L' : 'M'}${x},${y}`;
  }).join(' ');
  const along = pickupDist + progress * (dropoffDist - pickupDist);
  const [px, py] = mapPoint(sample(along).position, overview);
  const [sx, sy] = mapPoint(sample(pickupDist).position, overview);
  const [ex, ey] = mapPoint(sample(dropoffDist).position, overview);
  const showRoute = phase !== 'explore';
  const stroke = overview ? 2 : 4.5;
  return `<div class="map"><svg viewBox="0 0 280 245"><rect width="280" height="245" fill="#4a5661"/>
    <path d="${geofencePath()}" fill="#55627033" stroke="#7a8c88" stroke-width="1.2" stroke-dasharray="3 3"/>
    <path d="${line}" stroke="${showRoute ? '#2ee6d6' : '#2ee6d644'}" stroke-width="${stroke}" fill="none" stroke-linecap="round"/>
    <circle cx="${sx}" cy="${sy}" r="7" fill="#243038" stroke="#f4f4f4" stroke-width="3"/>
    <circle cx="${sx}" cy="${sy}" r="2.2" fill="#2ee6d6"/>
    <rect x="${(ex - 5).toFixed(1)}" y="${(ey - 5).toFixed(1)}" width="10" height="10" fill="#f4f4f4"/>
    <circle data-cab="1" cx="${px}" cy="${py}" r="6.5" fill="#243038" stroke="#f4f4f4" stroke-width="3"/>
    <circle data-cab-core="1" cx="${px}" cy="${py}" r="2" fill="#2ee6d6"/></svg>
    <button class="map-expand" type="button" aria-label="Toggle map zoom">${overview ? '⊕' : '⌖'}</button></div>`;
}

function setBoot(text: string, pct: number) {
  const status = document.querySelector('#boot-status');
  const fill = document.querySelector<HTMLElement>('#boot-fill');
  if (status) status.textContent = text;
  if (fill) fill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
}

function hideBoot() {
  document.getElementById('boot')?.remove();
}

function readRide(): string | null {
  try { return sessionStorage.getItem(RIDE_KEY); } catch { return null; }
}

function saveRide() {
  try {
    if (phase === 'explore' || phase === 'complete') {
      sessionStorage.removeItem(RIDE_KEY);
      return;
    }
    const snap: RideSnapshot = {
      v: 1, phase, distance, belted, paused, temperature, muted, destinationId, phoneVisible,
    };
    sessionStorage.setItem(RIDE_KEY, JSON.stringify(snap));
  } catch { /* private mode */ }
}

function showGpuFailure(message: string) {
  let panel = document.getElementById('gpu-failure');
  if (!panel) {
    panel = document.createElement('div');
    panel.id = 'gpu-failure';
    panel.innerHTML = '<p></p><button type="button">Reload</button>';
    panel.querySelector('button')?.addEventListener('click', () => location.reload());
    document.body.appendChild(panel);
  }
  const copy = panel.querySelector('p');
  if (copy) copy.textContent = message;
}

function setPhase(next: Phase) {
  const prev = phase;
  doorRequested = keepDoorRequest(next, doorRequested);
  if (next === 'ride' && prev === 'boarded') curbState = CURB_PULL;
  phase = next;
  elapsed = 0;
  if (next === 'arrived' || next === 'exited' || next === 'complete') phoneVisible = true;
  const status = document.querySelector('#phase-status');
  if (status) status.textContent = next;
  saveRide();
  renderUI();
}
function toast(text: string) {
  const el = document.querySelector('#toast')!;
  el.textContent = text;
  el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 2800);
}

function lampForPhase() {
  if (!cabMounted) return;
  cabPhaseApplied = phase;
  cab.setPhase(phase);
}

function renderUI() {
  lampForPhase();
  const dest = destinationById(destinationId);
  document.querySelector('#location-name')!.textContent = phase === 'complete' || phase === 'arrived' || phase === 'exited' ? dest.name : PICKUP.name;
  document.querySelector('#location-detail')!.textContent = phase === 'explore'
    ? 'DOWNTOWN · CAPITOL NORTH · LAKE SOUTH'
    : phase === 'dispatch' || phase === 'pickup' ? 'MATCH MEGALAMP AND PLATE'
    : 'CONGRESS AVENUE · SIMULATED RIDE';
  const chapter = document.querySelector<HTMLElement>('.chapter')!;
  chapter.style.display = phase === 'explore' ? 'block' : 'none';
  phone.hidden = !phoneVisible || phase === 'ride';
  phone.classList.toggle('matching', phase === 'dispatch');
  phone.classList.toggle('enter-glow', phase === 'pickup');
  // Shrink and drop the phone while matching so the front bar and plate stay in view.
  phone.classList.toggle('match-clear', phase === 'dispatch' || phase === 'pickup');
  phone.style.setProperty('--lamp', MEGALAMP.hex);
  cabin.hidden = phase !== 'ride' && phase !== 'boarded' && phase !== 'arrived';
  cabin.classList.toggle('riding', phase === 'ride');
  const map = mapMarkup((distance - pickupDist) / Math.max(1, dropoffDist - pickupDist));
  phoneMap.innerHTML = map;
  const destInside = pointInRing(dest.lon, dest.lat, AUSTIN_ROBOTAXI_GEOFENCE);
  const inside = pointInRing(PICKUP.lon, PICKUP.lat, AUSTIN_ROBOTAXI_GEOFENCE) && destInside;
  const canStart = belted && door < 0.08;
  const walkBtn = '<button class="text-btn" id="walk-around" type="button">Walk the block</button>';
  let actions = '';
  const options = DESTINATIONS.map((item) => `<option value="${item.id}"${item.id === dest.id ? ' selected' : ''}>${item.name}</option>`).join('');
  const where = `<label class="where" for="destination"><span class="mag" aria-hidden="true"></span><span class="where-copy"><b>Where to?</b><select id="destination" aria-label="Destination">${options}</select></span></label>`;
  const places = `<div class="chips"><span class="chip-pill">Home</span><span class="chip-pill">Work</span><span class="chip-pill">${dest.name.split(',')[0]}</span></div>
    <button class="place-row" type="button"><i class="pin"></i><span><b>Congress Ave</b><small>Austin</small></span></button>
    <button class="place-row" type="button"><i class="pin"></i><span><b>The Capitol</b><small>Downtown</small></span></button>`;
  if (phase === 'explore') body.innerHTML = `<h2 class="sr-only">Where to?</h2>
    ${where}
    ${places}
    <div class="route-card"><div class="route-row"><i class="dot"></i><div><small>PICKUP</small><b>${PICKUP.name}</b></div><span class="chip in">In area</span></div>
    <div class="route-row"><i class="square"></i><div><small>DROP OFF</small><b>${dest.name}</b></div><span class="chip ${destInside ? 'in' : 'out'}">${destInside ? 'In area' : 'Outside'}</span></div></div>
    <div class="ride-options" role="group" aria-label="Vehicle">
      <button type="button" class="option on" id="opt-cab"><b>Cybercab</b><small>2 seats</small><span id="dispatch-eta">~3 min</span></button>
      <button type="button" class="option" id="opt-y"><b>Model Y</b><small>4 seats</small><span>Later</span></button>
    </div>
    <div class="fare"><span><b class="fare-name">Cybercab</b> <small>Simulated fare · not Tesla pricing</small></span><b>$4.20</b></div>
    <p class="geo-note">${destInside ? GEOFENCE_NOTE : 'That place is outside this sim downtown ring, so Confirm stays off.'}</p>
    <p class="micro">Unofficial fan sim. Not affiliated with Tesla. No real booking, fare, or vehicle.</p>`;
  if (phase === 'explore') actions = `<button class="primary" id="request" ${inside ? '' : 'disabled'}>Confirm</button>${walkBtn}`;
  if (phase === 'dispatch') body.innerHTML = `<h2 class="sr-only">On the way</h2>
    <div class="vehicle-row"><div class="car-thumb" aria-hidden="true"></div>
    <div class="vehicle-meta"><div class="plate-badge"><span>TEXAS</span><b>${VEHICLE_PLATE}</b></div>
    <div class="color-line"><i style="background:${MEGALAMP.hex}"></i><b>${MEGALAMP.name}</b></div></div>
    <b class="eta" id="dispatch-eta">${arrivalCopy(Math.max(0, pickupDist - distance))}</b></div>
    <p class="phone-sub">Match the front light bar and the plate before you get in.</p>`;
  if (phase === 'dispatch') actions = `<button class="text-btn" id="cancel" type="button">Cancel</button>${walkBtn}`;
  if (phase === 'pickup') body.innerHTML = `<div class="enter-arrow" aria-hidden="true"></div>
    <p class="enter-kicker">Your Cybercab</p>
    <p class="enter-distance">12 m</p>
    <div class="plate-badge enter-plate"><span>TEXAS</span><b>${VEHICLE_PLATE}</b></div>
    <p class="phone-sub enter-copy">The front bar is ${MEGALAMP.name}. Match this screen, then open the doors.</p>`;
  if (phase === 'pickup') actions = `<div class="enter-row"><button class="text-btn" id="honk" type="button">Honk</button><button class="text-btn" id="flash" type="button">Flash</button></div><button class="primary" id="enter" type="button">Open doors</button><button class="text-btn" id="cancel" type="button">Cancel ride</button>${walkBtn}`;
  if (phase === 'boarded') body.innerHTML = `<h2>Buckle up</h2><p class="phone-sub">The door closes once everyone is buckled. Then tap Start Ride here or on the cabin screen.</p>`;
  if (phase === 'boarded') actions = `<button class="secondary" id="buckle-phone">${belted ? 'Seatbelt fastened' : 'Fasten seatbelt'}</button><button class="primary" id="start-phone" ${canStart ? '' : 'disabled'}>${belted && !canStart ? 'Closing door…' : 'Start Ride'}</button>`;
  if (phase === 'arrived') body.innerHTML = `<h2>You've arrived</h2><p class="phone-sub">${dest.name}. Parked with hazards on.</p>`;
  if (phase === 'arrived') actions = '<button class="primary" id="exit-phone">Open door</button>';
  if (phase === 'exited') body.innerHTML = `<h2>How was your ride?</h2>
    <div class="stars" role="group" aria-label="Rate this ride">${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="star" data-star="${n}" aria-label="${n} star">★</button>`).join('')}</div>
    <p class="phone-sub">Check for belongings. The doors close after you finish.</p>`;
  if (phase === 'exited') actions = `<button class="primary" id="finish">Done</button>${walkBtn}`;
  if (phase === 'complete') body.innerHTML = `<h2>Trip complete</h2><p class="phone-sub">Thanks for riding. Unofficial fan sim, not a Tesla trip or booking.</p>
    <div class="stars" role="group" aria-label="Rate this ride">${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="star" data-star="${n}" aria-label="${n} star">★</button>`).join('')}</div>
    <div class="trip-summary"><span>Distance<b>${((dropoffDist - pickupDist) / 1000).toFixed(2)} km</b></span><span>Megalamp<b>${MEGALAMP.name}</b></span></div>`;
  if (phase === 'complete') actions = `<button class="primary" id="restart">Request</button>${walkBtn}`;
  phoneActions.innerHTML = actions;
  if (phase === 'boarded' || phase === 'ride' || phase === 'arrived') {
    const remainingM = Math.max(0, dropoffDist - distance);
    const eta = Math.max(1, Math.ceil(remainingM / 12));
    const boardedCopy = belted && !canStart
      ? 'Closing the door. Start Ride unlocks when it is shut.'
      : 'Buckle up. The door closes when everyone is buckled. Then Start Ride.';
    const rideStatus = phase === 'ride' && !paused ? 'EN ROUTE' : 'PARK';
    const kicker = phase === 'arrived' ? 'ARRIVED' : phase === 'boarded' ? 'BUCKLE UP' : 'DESTINATION';
    cabin.innerHTML = `<div class="cabin-header"><span class="cabin-status">${rideStatus}</span><span class="js-clock">6:42</span><span>${temperature}°</span><span>${belted ? 'BELT' : 'UNBUCKLED'}</span><span class="cabin-fan">FAN SIM</span></div>
      <div class="cabin-grid"><div class="cabin-map">${map}</div>
      <div class="cabin-copy"><small>${kicker}</small>
      <h2>${dest.name}</h2>
      <p>${phase === 'boarded' ? boardedCopy : phase === 'arrived' ? 'In Park. Hazards on. Open the door, step out, then complete the trip in the app.' : `<span id="ride-eta">${eta} min · ${remainingM / 1000 > 0 ? (remainingM / 1000).toFixed(2) : '0.00'} km remaining</span>`}</p>
      <div class="cabin-actions">${phase === 'boarded' ? `<button class="secondary" id="buckle">${belted ? 'Seatbelt fastened' : 'Fasten seatbelt'}</button><button class="primary" id="start-ride" ${canStart ? '' : 'disabled'}>Start Ride</button>` : phase === 'arrived' ? '<button class="primary" id="exit-cabin">Open door</button>' : `<button class="secondary" id="pause">${paused ? 'Resume ride' : 'Pull over'}</button>`}</div>
      </div></div>
      <div class="cabin-bottom">
        <button id="temp-down" aria-label="Lower cabin temperature">−</button><b>${temperature}°</b><button id="temp-up" aria-label="Raise cabin temperature">+</button>
        <span>AUTO</span>
        <button id="music">${muted ? 'Sound off' : 'Media'}</button>
        <button id="support" class="ghost">Support</button>
      </div>`;
  }
  const fasten = () => { if (!belted) { belted = true; saveRide(); renderUI(); } };
  const tryStart = () => {
    if (phase !== 'boarded' || !belted || door > 0.08) return;
    startAudio();
    cam = 'chase';
    mapOverview = false;
    paused = false;
    setPhase('ride');
  };
  bind('request', () => {
    if (!inside) { toast('That destination is outside this sim downtown ring.'); return; }
    distance = stageDist;
    speedMps = 0;
    hold = 0;
    placeCab(stageDist, 0);
    cam = 'chase';
    // Side angle shows the front bar and plate while match-clear parks the phone low-right.
    orbitYaw = 0.48;
    orbitPitch = 0.05;
    mapOverview = false;
    setPhase('dispatch');
    toast('On the way. Match Violet and plate ' + VEHICLE_PLATE + '. WASD walks.');
  });
  bind('cancel', () => {
    cam = 'walk';
    distance = stageDist;
    speedMps = 0;
    doorRequested = false;
    belted = false;
    paused = false;
    setPhase('explore');
  });
  bind('walk-around', () => {
    phoneVisible = false;
    if (phase !== 'ride' && phase !== 'boarded' && phase !== 'arrived') cam = 'walk';
    renderUI();
  });
  bind('honk', () => toast('Horn.'));
  bind('flash', () => toast('Lights flashing.'));
  bind('opt-y', () => toast('This simulation assigns the Cybercab.'));
  bind('enter', () => {
    lookYaw = cab.group.rotation.y;
    lookPitch = 0.08;
    cam = 'cabin';
    startAudio();
    doorRequested = true;
    setPhase('boarded');
  });
  bind('buckle', fasten);
  bind('buckle-phone', fasten);
  bind('start-ride', tryStart);
  bind('start-phone', tryStart);
  const leaveCabin = () => {
    doorRequested = true;
    walk = cab.group.position.clone().add(curbShift(dropoffDist, CURB_PULL + 2.4));
    walk.y = ROAD_Y + 1.62;
    lookYaw = cab.group.rotation.y + 0.9;
    lookPitch = -0.06;
    phoneVisible = true;
    cam = 'walk';
    setPhase('exited');
  };
  bind('exit-phone', leaveCabin);
  bind('exit-cabin', leaveCabin);
  bind('finish', () => { doorRequested = false; setPhase('complete'); });
  bind('restart', () => {
    distance = stageDist; speedMps = 0; paused = false; belted = false; cam = 'walk'; doorRequested = false; mapOverview = true;
    hold = 0; curbState = 0;
    walk = pickup.position.clone().add(curbShift(pickupDist, 1.8));
    walk.y = ROAD_Y + 1.62;
    const again = project(CAPITOL.lon, CAPITOL.lat).sub(walk);
    lookYaw = Math.atan2(-again.x, -again.z);
    lookPitch = -0.11;
    setPhase('explore');
  });
  bind('pause', () => { paused = !paused; saveRide(); renderUI(); });
  bind('temp-down', () => { temperature = Math.max(16, temperature - 1); saveRide(); renderUI(); });
  bind('temp-up', () => { temperature = Math.min(28, temperature + 1); saveRide(); renderUI(); });
  bind('music', () => {
    muted = !muted;
    if (!audio && !muted) startAudio();
    if (gain) gain.gain.value = muted ? 0 : 1;
    saveRide();
    renderUI();
  });
  document.querySelectorAll<HTMLButtonElement>('.map-expand').forEach((button) => {
    button.addEventListener('click', () => { mapOverview = !mapOverview; renderUI(); });
  });
  document.querySelector('#destination')?.addEventListener('change', (event) => {
    const value = (event.target as HTMLSelectElement).value;
    if (DESTINATIONS.some((item) => item.id === value)) destinationId = value;
    saveRide();
    renderUI();
  });
  bind('support', () => toast('Simulated support only. This does not contact Tesla or emergency services.'));
  bind('alerts', () => toast('No new alerts. This preview does not connect to Tesla.'));
  document.querySelectorAll<HTMLButtonElement>('.star').forEach((button) => {
    button.addEventListener('click', () => {
      const picked = Number(button.dataset.star);
      document.querySelectorAll<HTMLButtonElement>('.star').forEach((star) => {
        star.classList.toggle('on', Number(star.dataset.star) <= picked);
      });
    });
  });
  syncChrome();
}

function bind(id: string, fn: () => void) {
  document.getElementById(id)?.addEventListener('click', fn);
}

function syncChrome() {
  const stick = document.getElementById('stick');
  const showPhone = document.getElementById('show-phone');
  const walking = cam === 'walk' && phase !== 'ride' && phase !== 'boarded' && phase !== 'arrived';
  if (stick) stick.hidden = !(coarsePointer && walking && !phoneVisible);
  if (showPhone) showPhone.hidden = !coarsePointer || phoneVisible || phase === 'ride' || phase === 'boarded' || phase === 'arrived';
  const status = document.querySelector('#phase-status');
  const heading = document.querySelector('#phone h2');
  if (status && heading) status.textContent = heading.textContent || phase;
}

function updateRideReadout() {
  const remainingM = Math.max(0, dropoffDist - distance);
  const eta = Math.max(1, Math.ceil(remainingM / 12));
  const etaEl = document.querySelector('#ride-eta');
  if (etaEl) etaEl.textContent = `${eta} min · ${(remainingM / 1000).toFixed(2)} km remaining`;
  const dispatchEta = document.querySelector('#dispatch-eta');
  if (dispatchEta && phase === 'dispatch') dispatchEta.textContent = arrivalCopy(Math.max(0, pickupDist - distance));
}

function updateMapDots() {
  const overview = mapIsOverview();
  const progress = THREE.MathUtils.clamp((distance - pickupDist) / Math.max(1, dropoffDist - pickupDist), 0, 1);
  const along = pickupDist + progress * (dropoffDist - pickupDist);
  const [px, py] = mapPoint(sample(along).position, overview);
  document.querySelectorAll('[data-cab],[data-cab-core]').forEach((node) => {
    node.setAttribute('cx', String(px));
    node.setAttribute('cy', String(py));
  });
}

let audio: AudioContext | undefined;
let gain: GainNode | undefined;
let roadGain: GainNode | undefined;
let doorGain: GainNode | undefined;
let noiseBuffer: AudioBuffer | undefined;
let heardBlink = false;
let lastDoorSound = 0;
function startAudio() {
  if (audio) return;
  audio = new AudioContext();
  gain = audio.createGain();
  gain.gain.value = muted ? 0 : 1;
  gain.connect(audio.destination);
  noiseBuffer = audio.createBuffer(1, audio.sampleRate * 2, audio.sampleRate);
  const data = noiseBuffer.getChannelData(0);
  for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
  const road = audio.createBufferSource();
  road.buffer = noiseBuffer;
  road.loop = true;
  const roadFilter = audio.createBiquadFilter();
  roadFilter.type = 'lowpass';
  roadFilter.frequency.value = 240;
  roadGain = audio.createGain();
  roadGain.gain.value = 0;
  road.connect(roadFilter);
  roadFilter.connect(roadGain);
  roadGain.connect(gain);
  road.start();
  const hush = audio.createBufferSource();
  hush.buffer = noiseBuffer;
  hush.loop = true;
  const hushFilter = audio.createBiquadFilter();
  hushFilter.type = 'bandpass';
  hushFilter.frequency.value = 380;
  hushFilter.Q.value = 0.7;
  const hushGain = audio.createGain();
  hushGain.gain.value = 0.012;
  hush.connect(hushFilter);
  hushFilter.connect(hushGain);
  hushGain.connect(gain);
  hush.start();
  const doorSrc = audio.createBufferSource();
  doorSrc.buffer = noiseBuffer;
  doorSrc.loop = true;
  const doorFilter = audio.createBiquadFilter();
  doorFilter.type = 'lowpass';
  doorFilter.frequency.value = 900;
  doorGain = audio.createGain();
  doorGain.gain.value = 0;
  doorSrc.connect(doorFilter);
  doorFilter.connect(doorGain);
  doorGain.connect(gain);
  doorSrc.start();
}
function blip() {
  if (!audio || !gain || !noiseBuffer || muted) return;
  const src = audio.createBufferSource();
  src.buffer = noiseBuffer;
  const filter = audio.createBiquadFilter();
  filter.type = 'highpass';
  filter.frequency.value = 1600;
  const click = audio.createGain();
  const now = audio.currentTime;
  click.gain.setValueAtTime(0.2, now);
  click.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
  src.connect(filter);
  filter.connect(click);
  click.connect(gain);
  src.start(now);
  src.stop(now + 0.05);
}
function pumpAudio() {
  if (!gain) return;
  gain.gain.value = muted ? 0 : 1;
  if (roadGain) roadGain.gain.value = muted ? 0 : roadLevel(speedMps);
  if (doorGain) doorGain.gain.value = muted ? 0 : Math.min(0.05, Math.abs(door - lastDoorSound) * 1.4);
  lastDoorSound = door;
  if (!cabMounted) return;
  const lights = cab.lightState();
  const signaling = lights.hazard || lights.turn !== 'none';
  if (signaling && lights.blink !== heardBlink) blip();
  heardBlink = lights.blink;
}

let dragging = false, lx = 0, ly = 0;
canvas.addEventListener('pointerdown', e => {
  if ((e.target as Node) !== canvas) return;
  dragging = true; lx = e.clientX; ly = e.clientY; canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointerup', () => { dragging = false; });
canvas.addEventListener('pointercancel', () => { dragging = false; });
canvas.addEventListener('pointermove', e => {
  if (!dragging) return;
  const dx = (e.clientX - lx) * 0.0035;
  const dy = (e.clientY - ly) * 0.003;
  if (cam === 'chase') {
    orbitYaw = THREE.MathUtils.clamp(orbitYaw - dx, -0.1, 0.72);
    orbitPitch = THREE.MathUtils.clamp(orbitPitch - dy, -0.02, 0.42);
  } else {
    lookYaw -= dx;
    lookPitch = THREE.MathUtils.clamp(lookPitch - dy, -0.65, 0.5);
  }
  lx = e.clientX; ly = e.clientY;
});
async function toggleFullscreen() {
  const root = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else if (root.requestFullscreen) await root.requestFullscreen();
    else root.webkitRequestFullscreen?.();
  } catch {
    toast('Fullscreen is unavailable in this browser.');
  }
}

window.addEventListener('keydown', (event) => {
  const target = event.target;
  if (target instanceof HTMLElement && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')) return;
  if (event.repeat) return;
  const key = event.key.toLowerCase();
  keys.add(key);
  if (key === 'p') {
    const next = togglePhone(phase, phoneVisible);
    if (next.ignored) toast('The phone comes back when you arrive.');
    else { phoneVisible = next.visible; renderUI(); }
  }
  if (key === 'c') {
    cam = cam === 'chase' ? (phase === 'boarded' || phase === 'ride' || phase === 'arrived' ? 'cabin' : 'walk') : 'chase';
    syncChrome();
    toast(cam === 'chase' ? 'Chase camera' : cam === 'cabin' ? 'Cabin camera' : 'Walk camera');
  }
  if (key === 'f') void toggleFullscreen();
});
window.addEventListener('keyup', e => keys.delete(e.key.toLowerCase()));
window.addEventListener('blur', () => keys.clear());
function persistGraphics() {
  try {
    localStorage.setItem(GRAPHICS_KEY, JSON.stringify({
      v: 1,
      mode: qualityMode,
      overrides: graphicsOverrides,
      // Persist false explicitly so force-off survives reload; true is the auto default.
      webgpu: webgpuPreference,
    }));
  } catch { /* private mode */ }
}

function gfxLabel() {
  const preset = QUALITY_LABEL[quality];
  return qualityMode === 'auto' ? `Auto · ${preset}` : preset;
}

function syncGfxMenu() {
  const menu = document.getElementById('gfx-menu');
  if (!menu) return;
  menu.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((button) => {
    button.classList.toggle('on', button.dataset.mode === qualityMode);
  });
  const current = document.getElementById('gfx-current');
  if (current) current.textContent = lockSoftware ? 'Software graphics stay on Low.' : `Preset in use: ${gfxLabel()}`;
  const backendEl = document.getElementById('gfx-backend');
  if (backendEl) {
    backendEl.textContent = renderBackend === 'webgpu'
      ? `Renderer: ${pipeline.gpuLabel}`
      : `Renderer: ${pipeline.gpuLabel}${webgpuPreference ? ' (WebGPU requested — not active)' : ''}`;
  }
  const shadows = menu.querySelector<HTMLInputElement>('[data-toggle="shadows"]');
  const aa = menu.querySelector<HTMLInputElement>('[data-toggle="aa"]');
  const post = menu.querySelector<HTMLInputElement>('[data-toggle="post"]');
  const webgpuToggle = menu.querySelector<HTMLInputElement>('[data-toggle="webgpu"]');
  const webgpuRow = document.getElementById('gfx-webgpu-row');
  if (shadows) shadows.checked = graphics.shadows;
  if (aa) aa.checked = graphics.aa;
  if (post) post.checked = graphics.post;
  const showWebgpu = webgpuApiAvailable();
  webgpuRow?.toggleAttribute('hidden', !showWebgpu);
  if (webgpuToggle) {
    webgpuToggle.checked = webgpuPreference;
    webgpuToggle.disabled = false;
  }
}

const hdriCache = new Map<string, THREE.DataTexture>();
let activeHdriFile: string | null = null;
let hdriEnv: THREE.Texture | null = null;

async function ensureHdri(forQuality: Quality) {
  const file = hdriFileFor(forQuality, skyMode);
  if (file === activeHdriFile && scene.environment) return;
  try {
    let hdri = hdriCache.get(file);
    if (!hdri) {
      hdri = await new HDRLoader().loadAsync(`${import.meta.env.BASE_URL}textures/${file}`);
      hdri.mapping = THREE.EquirectangularReflectionMapping;
      hdriCache.set(file, hdri);
    }
    scene.background = hdri;
    scene.backgroundIntensity = skyMode === 'evening' ? 1.18 : (forQuality === 'low' ? 1.28 : 1.38);
    const env = pmrem.fromEquirectangular(hdri).texture;
    const previous = hdriEnv;
    scene.environment = env;
    hdriEnv = env;
    if (previous && previous !== env) previous.dispose();
    activeHdriFile = file;
  } catch {
    /* keep prior sky / solid fallback */
  }
}

function applyQuality(next: Quality, announce = true) {
  if (lockSoftware && next !== 'low') {
    if (announce) toast('Software graphics stay on Low.');
    next = 'low';
  }
  quality = next;
  graphics = graphicsFor(quality, graphicsOverrides);
  const ratio = pixelRatioFor(devicePixelRatio, quality, { software: softwareGl, coarse: coarsePointer }, graphics.pixelScale);
  renderer.setPixelRatio(ratio);
  renderer.setSize(innerWidth, innerHeight);
  composer?.setPixelRatio(ratio);
  composer?.setSize(innerWidth, innerHeight);
  webgpuPost?.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = graphics.shadows && graphics.shadowSize > 0;
  lighting.apply(graphics, quality, lockSoftware);
  lighting.hookObject(scene);
  if (ssaoPass) {
    ssaoPass.enabled = graphics.post && quality !== 'low' && !coarsePointer && !lockSoftware;
    ssaoPass.kernelRadius = quality === 'ultra' ? 12 : quality === 'high' ? 8 : 5;
    ssaoPass.minDistance = 0.002;
    ssaoPass.maxDistance = quality === 'ultra' ? 0.2 : quality === 'high' ? 0.12 : 0.07;
  }
  if (bloomPass) {
    bloomPass.enabled = graphics.post && !lockSoftware && !coarsePointer;
    bloomPass.threshold = quality === 'ultra' ? 0.74 : 0.82;
    bloomPass.strength = !graphics.post || coarsePointer ? 0 : quality === 'ultra' ? 0.16 : quality === 'high' ? 0.1 : 0.045;
    bloomPass.radius = quality === 'ultra' ? 0.38 : 0.28;
  }
  if (smaaPass) smaaPass.enabled = graphics.aa && !coarsePointer && !lockSoftware;
  if (gradePass) gradePass.enabled = graphics.post && !lockSoftware;
  webgpuPost?.apply({
    quality,
    post: graphics.post,
    aa: graphics.aa,
    ssr: graphics.reflections === 'ssr' || quality === 'high',
    coarse: coarsePointer,
  });
  scene.environmentIntensity = quality === 'ultra' ? 1.28 : quality === 'high' ? 1.2 : quality === 'low' ? 0.9 : 1.12;
  renderer.toneMappingExposure = skyMode === 'evening'
    ? (quality === 'low' ? 0.88 : 0.92)
    : (quality === 'ultra' ? 1.0 : quality === 'low' ? 0.94 : 0.98);
  world.setRoadFidelity(quality);
  void ensureHdri(quality);
  if (cabMounted) cab.setContactDisc(showContactDisc(graphics.shadows));
  document.querySelector('#settings')?.setAttribute('aria-label', `${gfxLabel()} graphics. Activate to open settings.`);
  syncGfxMenu();
  if (announce) {
    const backendNote = renderBackend === 'webgpu' ? ' · WebGPU' : '';
    toast(`${gfxLabel()} graphics${backendNote}`);
  }
}
applyQuality(quality, false);
const gfxMenu = document.getElementById('gfx-menu');
bind('settings', () => {
  if (!gfxMenu) return;
  const open = gfxMenu.hasAttribute('hidden');
  gfxMenu.toggleAttribute('hidden', !open);
  document.getElementById('settings')?.setAttribute('aria-expanded', String(open));
  syncGfxMenu();
});
gfxMenu?.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((button) => {
  button.addEventListener('click', () => {
    const mode = button.dataset.mode;
    if (mode !== 'auto' && mode !== 'low' && mode !== 'medium' && mode !== 'high' && mode !== 'ultra') return;
    qualityMode = mode;
    adaptState = emptyAdaptState();
    applyQuality(lockSoftware ? 'low' : resolvedQuality(qualityMode, hardware), true);
    persistGraphics();
    void restyleWorld();
  });
});
gfxMenu?.querySelectorAll<HTMLInputElement>('[data-toggle]').forEach((input) => {
  input.addEventListener('change', () => {
    const key = input.dataset.toggle;
    if (key === 'webgpu') {
      webgpuPreference = input.checked;
      persistGraphics();
      toast(webgpuPreference
        ? 'Reloading with WebGPU…'
        : 'Reloading with WebGPU forced off (WebGL)…');
      location.reload();
      return;
    }
    if (key !== 'shadows' && key !== 'aa' && key !== 'post') return;
    graphicsOverrides = { ...graphicsOverrides, [key]: input.checked };
    applyQuality(quality, false);
    persistGraphics();
  });
});
bind('show-phone', () => { phoneVisible = true; renderUI(); });
document.querySelector('#boot-retry')?.addEventListener('click', () => location.reload());
canvas.addEventListener('webglcontextlost', (event) => {
  event.preventDefault();
  showGpuFailure('Graphics reset. Reload the page to continue.');
});

const chaseOffset = new THREE.Vector3();
const chaseOffsetSmoothed = new THREE.Vector3(0.4, 1.85, 6.2);
const lookTarget = new THREE.Vector3();
const lookTargetSmoothed = new THREE.Vector3();
const desiredCam = new THREE.Vector3();
const localCam = new THREE.Vector3();
const invQuat = new THREE.Quaternion();
const walkMove = new THREE.Vector3();
const upAxis = new THREE.Vector3(0, 1, 0);
const cabinEye = new THREE.Vector3();
const cabinLook = new THREE.Vector3();
const routeSide = new THREE.Vector3();
const routeTangent = new THREE.Vector3();
let cabYawTarget = 0;
let chaseLookReady = false;

const walkHere = new THREE.Vector3();
const walkAhead = new THREE.Vector3();
let walkAnchor = 8;
function constrainWalk() {
  let best = walkAnchor;
  let bestD = Infinity;
  const start = Math.max(8, walkAnchor - 48);
  const end = Math.min(Math.max(12, routeLength - 8), walkAnchor + 48);
  for (let d = start; d <= end; d += 8) {
    const p = samplePathInto(route, cumulative, d, sampleScratch).position;
    const dx = walk.x - p.x;
    const dz = walk.z - p.z;
    const dist = dx * dx + dz * dz;
    if (dist < bestD) { bestD = dist; best = d; }
  }
  walkAnchor = best;
  const here = samplePathInto(route, cumulative, best, walkHere);
  const ahead = samplePathInto(route, cumulative, Math.min(routeLength - 0.4, best + 6), walkAhead);
  routeTangent.copy(ahead.position).sub(here.position);
  routeTangent.y = 0;
  if (routeTangent.lengthSq() < 1e-6) return;
  routeTangent.normalize();
  routeSide.set(Math.cos(here.heading), 0, -Math.sin(here.heading));
  const dx = walk.x - here.position.x;
  const dz = walk.z - here.position.z;
  let lateral = dx * routeSide.x + dz * routeSide.z;
  const along = THREE.MathUtils.clamp(dx * routeTangent.x + dz * routeTangent.z, -6, 6);
  lateral = THREE.MathUtils.clamp(lateral, -12, 8);
  walk.x = here.position.x + routeTangent.x * along + routeSide.x * lateral;
  walk.z = here.position.z + routeTangent.z * along + routeSide.z * lateral;
  walk.y = ROAD_Y + 1.62;
}

function applyWalk(dt: number) {
  const ix = (Number(keys.has('d')) - Number(keys.has('a'))) + stickX;
  const iz = (Number(keys.has('s')) - Number(keys.has('w'))) + stickY;
  walkMove.set(ix, 0, iz);
  if (walkMove.lengthSq() > 1) walkMove.setLength(1);
  if (walkMove.lengthSq() < 0.0004) return;
  walkMove.applyAxisAngle(upAxis, lookYaw).multiplyScalar(dt * 4.4);
  walk.add(walkMove);
  constrainWalk();
}

let holdCam = false;

function updateCamera(dt: number) {
  if (holdCam) return;
  if (cam !== 'cabin' && (camera.fov !== 52 || camera.near !== 0.15)) {
    camera.fov = 52;
    camera.near = 0.15;
    camera.updateProjectionMatrix();
  }
  const view = cam;
  switch (view) {
    case 'cabin': {
      chaseLookReady = false;
      if (camera.fov !== 68 || camera.near !== 0.05) {
        camera.fov = 68;
        camera.near = 0.05;
        camera.updateProjectionMatrix();
      }
      cabinEye.set(CABIN_EYE.x, CABIN_EYE.y, CABIN_EYE.z).applyMatrix4(cab.group.matrixWorld);
      cabinLook.set(CABIN_LOOK.x, CABIN_LOOK.y, CABIN_LOOK.z).applyMatrix4(cab.group.matrixWorld);
      camera.position.copy(cabinEye);
      camera.up.set(0, 1, 0);
      camera.lookAt(cabinLook);
      const yawOff = (lookYaw - cab.group.rotation.y) * 0.35;
      const pitchOff = lookPitch - 0.08;
      camera.rotateY(yawOff);
      camera.rotateX(pitchOff);
      break;
    }
    case 'chase': {
      const face = phase === 'dispatch' || phase === 'pickup';
      if (face) chaseOffset.set(4.6, 2.05, -3.4);
      else chaseOffset.set(Math.sin(orbitYaw) * 1.6 + 0.4, 1.85 + orbitPitch * 0.8, 6.2);
      chaseOffset.y = Math.max(1.7, chaseOffset.y);
      // Soften face↔orbit rig changes and polyline wobble (hard 3.2 m snaps read as glitch on Mac).
      const offsetBlend = reduceMotion ? 1 : 1 - Math.exp(-dt * (face ? 5.5 : 3.2));
      chaseOffsetSmoothed.lerp(chaseOffset, offsetBlend);
      desiredCam.copy(chaseOffsetSmoothed).applyQuaternion(cab.group.quaternion).add(cab.group.position);
      const toDesired = camera.position.distanceTo(desiredCam);
      const tooClose = camera.position.distanceTo(cab.group.position) < cab.cameraClearance * 0.85;
      const snap = reduceMotion || toDesired > 10 || tooClose;
      const follow = snap ? 1 : 1 - Math.exp(-dt * (toDesired > 5 ? 5.2 : 3.6));
      camera.position.lerp(desiredCam, follow);
      invQuat.copy(cab.group.quaternion).invert();
      localCam.copy(camera.position).sub(cab.group.position).applyQuaternion(invQuat);
      if (localCam.length() < cab.cameraClearance) {
        localCam.setLength(cab.cameraClearance);
        localCam.applyQuaternion(cab.group.quaternion);
        camera.position.copy(cab.group.position).add(localCam);
      }
      lookTarget.set(face ? 0.2 : 0, face ? 0.82 : 0.62, face ? -0.1 : -7.2).applyQuaternion(cab.group.quaternion).add(cab.group.position);
      if (!chaseLookReady || reduceMotion) {
        lookTargetSmoothed.copy(lookTarget);
        chaseLookReady = true;
      } else {
        lookTargetSmoothed.lerp(lookTarget, 1 - Math.exp(-dt * 6.5));
      }
      camera.up.set(0, 1, 0);
      camera.lookAt(lookTargetSmoothed);
      break;
    }
    case 'walk': {
      chaseLookReady = false;
      applyWalk(dt);
      camera.position.lerp(walk, reduceMotion ? 1 : 1 - Math.exp(-dt * 6));
      camera.rotation.order = 'YXZ';
      camera.rotation.set(lookPitch, lookYaw, 0);
      break;
    }
    default: {
      const _never: never = view;
      return _never;
    }
  }
}

function placeCab(d: number, curb = 0, yawDt = 0) {
  const p = sample(THREE.MathUtils.clamp(d, 0.4, routeLength - 0.4));
  cab.group.position.copy(p.position);
  if (curb) cab.group.position.add(curbShift(d, curb));
  cab.group.position.y = ROAD_Y;
  cabYawTarget = p.heading;
  // Snap on teleports / first place; damp while rolling so chase cam does not whip at OSM joints.
  if (yawDt <= 0) cab.group.rotation.y = cabYawTarget;
  else cab.group.rotation.y = dampAngle(cab.group.rotation.y, cabYawTarget, yawDt, 12, 0.75);
  appliedCurb = curb;
}
function update(dt: number) {
  elapsed += dt;
  world.update(dt);
  const walking = keys.has('w') || keys.has('a') || keys.has('s') || keys.has('d') || stickX * stickX + stickY * stickY > 0.04;
  if (walking && cam === 'chase' && phase !== 'ride' && phase !== 'boarded' && phase !== 'arrived') {
    walk.copy(camera.position);
    walk.y = ROAD_Y + 1.62;
    cam = 'walk';
  }
  const traffic = life.update(dt, distance, speedMps);
  if (phase === 'explore') {
    placeCab(stageDist, 0, dt);
    speedMps = 0;
    hold = 0;
  } else if (phase === 'dispatch') {
    const remaining = pickupDist - distance;
    const want = remaining > 18 ? 12.6 : Math.max(0, (remaining / 18) * 12.6);
    const rate = want + 0.2 >= speedMps ? 4.5 : 8;
    speedMps += THREE.MathUtils.clamp(want - speedMps, -rate * dt, rate * dt);
    if (want < 0.08 && speedMps < 0.2) speedMps = 0;
    distance = Math.min(pickupDist, distance + speedMps * dt);
    const pull = THREE.MathUtils.smoothstep(pickupDist - 22, pickupDist - 1.4, distance) * CURB_PULL;
    placeCab(distance, pull, dt);
    if (distance >= pickupDist - 0.25 && speedMps < 0.35) {
      distance = pickupDist;
      speedMps = 0;
      placeCab(pickupDist, CURB_PULL);
      hold += dt;
      if (hold > 0.4) setPhase('pickup');
    } else hold = 0;
  } else if (phase === 'pickup' || phase === 'boarded') {
    placeCab(pickupDist, CURB_PULL, dt);
    speedMps = 0;
  } else if (phase === 'ride') {
    const remaining = dropoffDist - distance;
    const cruise = Math.min(13.4, 5 + elapsed * 2.6);
    let want = paused ? 0 : remaining > 20 ? cruise : Math.max(0, (remaining / 20) * cruise);
    if (!paused && remaining > 18) want = blockedSpeed(want, traffic.stop, traffic.stopDist);
    const rate = want + 0.15 >= speedMps ? 2.6 : 7;
    speedMps += THREE.MathUtils.clamp(want - speedMps, -rate * dt, rate * dt);
    if (want < 0.08 && speedMps < 0.16) speedMps = 0;
    const curbTarget = paused
      ? CURB_PULL
      : THREE.MathUtils.smoothstep(dropoffDist - 18, dropoffDist - 1.6, distance) * CURB_PULL;
    curbState = THREE.MathUtils.damp(curbState, curbTarget, 2.4, dt);
    if (door < 0.04) distance = Math.min(dropoffDist, distance + speedMps * dt);
    placeCab(distance, curbState, dt);
    if (distance >= dropoffDist - 0.2 && speedMps < 0.55) {
      distance = dropoffDist;
      speedMps = 0;
      placeCab(dropoffDist, CURB_PULL);
      phoneVisible = true;
      cam = 'chase';
      setPhase('arrived');
    }
  } else {
    placeCab(dropoffDist, CURB_PULL, dt);
    speedMps = 0;
  }
  const wantDoor = doorTarget(phase, elapsed, belted, doorRequested, phase === 'dispatch' && hold > 0);
  door = stepDoor(door, wantDoor, dt, reduceMotion);
  const curbRate = (appliedCurb - prevAppliedCurb) / Math.max(dt, 1e-4);
  prevAppliedCurb = appliedCurb;
  if (phase !== cabPhaseApplied) {
    cabPhaseApplied = phase;
    cab.setPhase(phase);
  }
  cab.setDoor(door, 1);
  cab.setCabinView(cam === 'cabin');
  cab.update(dt, speedMps, camera.position.distanceTo(cab.group.position), curbRate);
  if (cam === 'cabin') cab.group.updateMatrixWorld();
  updateCamera(dt);
  pumpAudio();
  clockMinutes += dt * 0.35;
  const clockNow = clockLabel();
  if (clockNow !== clockShown) {
    clockShown = clockNow;
    document.querySelectorAll('.js-clock').forEach((node) => { node.textContent = clockNow; });
  }
  sun.position.copy(cab.group.position).add(sunOffset);
  sun.target.position.copy(cab.group.position);
  lighting.update(cab.group.position);
  const span = Math.max(1, dropoffDist - pickupDist);
  const progress = THREE.MathUtils.clamp((distance - pickupDist) / span, 0, 1) * 100;
  const mph = Math.round(speedMps * 2.237);
  const gear = gearLabel(speedMps, paused);
  if (progress !== hudProgress) {
    hudProgress = progress;
    hudProgressEl.style.width = `${progress}%`;
  }
  if (mph !== hudMph) {
    hudMph = mph;
    hudSpeedEl.textContent = String(mph).padStart(2, '0');
  }
  if (gear !== hudGear) {
    hudGear = gear;
    hudGearEl.textContent = gear;
  }
}

let readoutTimer = 0;
let saveTimer = 0;
let frame = 0;
const frameTimes: number[] = [];
function noteFrame(dt: number) {
  if (softwareGl || qualityMode !== 'auto' || document.hidden) return;
  frameTimes.push(dt);
  if (frameTimes.length < 45) return;
  const avg = frameTimes.reduce((sum, sample) => sum + sample, 0) / frameTimes.length;
  frameTimes.length = 0;
  const adapted = adaptQuality(quality, avg, adaptState);
  adaptState = adapted.state;
  if (!adapted.changed) return;
  applyQuality(adapted.preset, false);
  toast(adapted.changed === 'down' ? 'Graphics eased down to hold the frame rate.' : 'Graphics stepped up.');
  // Restyle only when dropping — stepping up can keep the lighter street budget without a hitch.
  if (adapted.changed === 'down') void restyleWorld();
}
function renderFrame() {
  if (webgpuPost) {
    const needPost = graphics.post || graphics.aa || graphics.reflections === 'ssr';
    if (needPost) webgpuPost.render();
    else renderer.render(scene, camera);
    return;
  }
  const cinematic = cabMounted && cam === 'chase' && (quality === 'high' || quality === 'ultra') && !lockSoftware && graphics.post;
  if (bokehPass) {
    bokehPass.enabled = cinematic;
    if (cinematic) {
      const dof = bokehPass.uniforms as Record<string, { value: number }>;
      dof.focus.value = Math.max(4, camera.position.distanceTo(cab.group.position));
      dof.aperture.value = 0.00016;
      dof.maxblur.value = 0.007;
    }
  }
  const ssrOn = !!lighting.ssr?.enabled;
  const ssaoOn = !!ssaoPass?.enabled;
  if (!graphics.post && !graphics.aa && !ssrOn && !ssaoOn && !bokehPass?.enabled) renderer.render(scene, camera);
  else composer?.render();
}
function animate(now: number) {
  requestAnimationFrame(animate);
  if (document.hidden || window.__cybercabPause) { last = now; return; }
  const dt = Math.min((now - last) / 1000, 0.25);
  last = now;
  update(dt);
  noteFrame(dt);
  readoutTimer += dt;
  saveTimer += dt;
  if (readoutTimer > 0.25) {
    readoutTimer = 0;
    updateMapDots();
    updateRideReadout();
  }
  if (saveTimer > 2) {
    saveTimer = 0;
    saveRide();
  }
  frame += 1;
  const shadowBusy = speedMps > 0.08 || phase === 'dispatch' || phase === 'ride' || door > 0.02;
  renderer.shadowMap.needsUpdate = graphics.shadows && (shadowBusy ? frame % 2 === 0 : frame % 20 === 0);
  renderFrame();
}
camera.position.copy(walk);
camera.rotation.order = 'YXZ';
camera.rotation.set(lookPitch, lookYaw, 0);

function restoreRide() {
  const saved = parseSnapshot(readRide());
  if (!saved) return;
  phase = saved.phase;
  distance = THREE.MathUtils.clamp(saved.distance, 0.4, routeLength - 0.4);
  belted = saved.belted;
  paused = saved.paused;
  temperature = saved.temperature;
  muted = saved.muted;
  destinationId = saved.destinationId;
  phoneVisible = saved.phase === 'arrived' || saved.phase === 'exited' ? true : saved.phoneVisible;
  elapsed = 0;
  speedMps = 0;
  if (saved.phase === 'pickup' || saved.phase === 'boarded') distance = pickupDist;
  if (saved.phase === 'arrived' || saved.phase === 'exited') distance = dropoffDist;
  if (saved.phase === 'boarded') cam = 'cabin';
  else if (saved.phase === 'exited') {
    cam = 'walk';
    doorRequested = true;
    walk = sample(dropoffDist).position.clone().add(curbShift(dropoffDist, CURB_PULL + 2.4));
    walk.y = ROAD_Y + 1.62;
  } else cam = 'chase';
  const atCurb = saved.phase === 'pickup' || saved.phase === 'boarded' || saved.phase === 'arrived' || saved.phase === 'exited';
  if (atCurb) curbState = CURB_PULL;
  placeCab(distance, atCurb ? CURB_PULL : 0);
}

function mountCab(loaded: Cybercab) {
  cab = loaded;
  cabMounted = true;
  scene.add(cab.group);
  cab.setContactDisc(showContactDisc(graphics.shadows));
  cab.group.position.copy(sample(stageDist).position);
  cab.group.position.y = ROAD_Y;
  cab.group.rotation.y = sample(stageDist).heading;
  restoreRide();
  uiReady = true;
  renderUI();
  requestAnimationFrame(animate);
  Object.assign(window, {
    render_game_to_text: () => {
      const doorBox = cab.doorMetrics();
      invQuat.copy(cab.group.quaternion).invert();
      localCam.copy(camera.position).sub(cab.group.position).applyQuaternion(invQuat);
      return JSON.stringify({
      phase, belted, distance, totalDistance: dropoffDist - pickupDist, paused, temperature, door,
      megalamp: MEGALAMP.name, plate: VEHICLE_PLATE, camera: cam, phoneVisible, destinationId,
      geofence: pointInRing(PICKUP.lon, PICKUP.lat, AUSTIN_ROBOTAXI_GEOFENCE),
      position: camera.position.toArray(),
      coordinates: 'meters; origin -97.745,30.264; X east, Y up, Z south',
      vehicle: cab.group.position.toArray(),
      cameraGap: Number(camera.position.distanceTo(cab.group.position).toFixed(2)),
      cameraLocal: localCam.toArray().map((n) => Number(n.toFixed(3))),
      doorLift: Number(doorBox.lift.toFixed(3)),
      doorTop: Number(doorBox.top.toFixed(3)),
      doorSpan: Number(doorBox.span.toFixed(3)),
      lights: cab.lightState(),
      wheelSpin: Number(cab.wheelSpin().toFixed(4)),
      wheelSteer: Number(cab.wheelSteer().toFixed(4)),
      speedMph: Math.round(speedMps * 2.23694),
      quality, qualityMode, reflections: graphics.reflections, cascades: graphics.cascades,
      forcedPreset: forcedPreset ?? null,
      renderBackend,
      webgpu: renderBackend === 'webgpu',
      webgpuPreference,
      webgpuGaps: webgpuPost?.gaps ?? [],
    });
    },
    advanceTime: (ms: number) => {
      for (let t = 0; t < ms; t += 16.667) update(Math.min(16.667, ms - t) / 1000);
      renderUI();
      renderFrame();
    },
    frameVehicle: (eye: number[], look: number[]) => {
      holdCam = true;
      camera.position.copy(new THREE.Vector3(eye[0], eye[1], eye[2]).applyMatrix4(cab.group.matrixWorld));
      camera.lookAt(new THREE.Vector3(look[0], look[1], look[2]).applyMatrix4(cab.group.matrixWorld));
      renderFrame();
    },
    releaseCamera: () => { holdCam = false; },
  });
}

const stickEl = document.getElementById('stick');
const nub = document.getElementById('nub');
let stickPointer = -1;
function setStick(clientX: number, clientY: number) {
  if (!stickEl) return;
  const rect = stickEl.getBoundingClientRect();
  let dx = (clientX - (rect.left + rect.width / 2)) / (rect.width * 0.35);
  let dy = (clientY - (rect.top + rect.height / 2)) / (rect.height * 0.35);
  const len = Math.hypot(dx, dy);
  if (len > 1) { dx /= len; dy /= len; }
  stickX = dx;
  stickY = dy;
  if (nub) nub.style.transform = `translate(${dx * 28}px, ${dy * 28}px)`;
}
function clearStick() {
  stickPointer = -1;
  stickX = 0;
  stickY = 0;
  if (nub) nub.style.transform = '';
}
stickEl?.addEventListener('pointerdown', (event) => {
  stickPointer = event.pointerId;
  stickEl.setPointerCapture(event.pointerId);
  setStick(event.clientX, event.clientY);
  event.preventDefault();
});
stickEl?.addEventListener('pointermove', (event) => {
  if (event.pointerId !== stickPointer) return;
  setStick(event.clientX, event.clientY);
});
const endStick = (event: PointerEvent) => {
  if (event.pointerId !== stickPointer) return;
  clearStick();
};
stickEl?.addEventListener('pointerup', endStick);
stickEl?.addEventListener('pointercancel', endStick);

void Promise.all([
  loadCybercab(),
  ensureHdri(quality),
  world.ready,
  assets.ready,
]).then(async ([loaded]) => {
  setBoot('Placing the Cybercab', 88);
  mountCab(loaded);
  setBoot('Dressing the avenue', 94);
  await restyleWorld();
  placeCab(distance, phase === 'pickup' || phase === 'boarded' || phase === 'arrived' ? CURB_PULL : 0);
  walk.y = ROAD_Y + 1.62;
  renderFrame();
  hideBoot();
  // Pedestrian packs load after the phone is interactive (spawnPerson was null → box peds).
  void assets.peopleReady.then(async () => {
    if (!cabMounted) return;
    await restyleWorld();
  }).catch((error) => console.warn('Pedestrian assets deferred load failed', error));
}).catch((error) => {
  console.error(error);
  setBoot('The Cybercab model did not load.', 100);
  document.getElementById('boot-retry')?.removeAttribute('hidden');
  toast('The Cybercab model did not load.');
});

window.addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  composer?.setSize(innerWidth, innerHeight);
  webgpuPost?.setSize(innerWidth, innerHeight);
  lighting.resize(innerWidth * renderer.getPixelRatio(), innerHeight * renderer.getPixelRatio());
});

