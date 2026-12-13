/** Pure ride rules. No Three.js, so node can test them without a GPU. */

export type Quality = 'low' | 'medium' | 'high' | 'ultra';
export type QualityMode = 'auto' | Quality;
export type ReflectionMode = 'off' | 'ibl' | 'probe' | 'ssr';
export type LodBand = 'near' | 'mid' | 'far';
export type TextureQuality = 'low' | 'high';
export type TextureResolution = '1k' | '2k';

export type GraphicsToggles = {
  pixelScale: number;
  shadows: boolean;
  shadowSize: number;
  cascades: number;
  reflections: ReflectionMode;
  lod: LodBand;
  aa: boolean;
  post: boolean;
  textures: TextureQuality;
};

/** Low/phone → 1K maps; Medium+ (`textures: 'high'`) → 2K. */
export function textureResolution(textures: TextureQuality): TextureResolution {
  return textures === 'low' ? '1k' : '2k';
}

export type HardwareProfile = {
  software: boolean;
  coarse: boolean;
  gpu?: string;
  deviceMemory?: number;
  cores?: number;
  width?: number;
  height?: number;
  dpr?: number;
};

export type StoredGraphics = {
  v: 1;
  mode: QualityMode;
  overrides?: Partial<GraphicsToggles>;
  /**
   * WebGPU preference. `true` / omitted → auto-on when `navigator.gpu` exists.
   * Explicit `false` forces WebGL (same as `?webgpu=0`). Toggle requires reload.
   */
  webgpu?: boolean;
};

export type AdaptState = {
  slowWindows: number;
  fastWindows: number;
  cooldown: number;
};

export const GRAPHICS_KEY = 'cybercab-graphics';
export const QUALITY_ORDER: readonly Quality[] = ['low', 'medium', 'high', 'ultra'];

export const PRESET_GRAPHICS: Record<Quality, GraphicsToggles> = {
  low: { pixelScale: 1, shadows: false, shadowSize: 0, cascades: 0, reflections: 'ibl', lod: 'near', aa: false, post: false, textures: 'low' },
  medium: { pixelScale: 1.15, shadows: true, shadowSize: 1024, cascades: 2, reflections: 'ibl', lod: 'mid', aa: true, post: true, textures: 'high' },
  high: { pixelScale: 1.35, shadows: true, shadowSize: 1536, cascades: 3, reflections: 'probe', lod: 'far', aa: true, post: true, textures: 'high' },
  ultra: { pixelScale: 1.5, shadows: true, shadowSize: 2048, cascades: 3, reflections: 'ssr', lod: 'far', aa: true, post: true, textures: 'high' },
};

export const QUALITY_LABEL: Record<Quality, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  ultra: 'Ultra',
};

export type RestorablePhase = 'dispatch' | 'pickup' | 'boarded' | 'ride' | 'arrived' | 'exited';

export type RideSnapshot = {
  v: 1;
  phase: RestorablePhase;
  distance: number;
  belted: boolean;
  paused: boolean;
  temperature: number;
  muted: boolean;
  destinationId: string;
  phoneVisible: boolean;
};

const RESTORABLE: readonly RestorablePhase[] = ['dispatch', 'pickup', 'boarded', 'ride', 'arrived', 'exited'];

/**
 * Full butterfly stroke, in seconds. The show car closes in about 1.5 s
 * (Tesla tutorial, source 0:42.6–0:44.1). The glTF `door_open` clip is the pose.
 */
export const DOOR_STROKE_S = 1.5;

/** Rear blink measured on the We, Robot show car: ~0.42 s on, ~0.25 s off. */
export const BLINK_ON_S = 0.42;
export const BLINK_OFF_S = 0.25;

/** Tire radius of the bundled glTF. Hubs sit at y = 0.372, so the tread meets y = 0. */
export const TIRE_RADIUS_M = 0.372;

export const CONGRESS_DESTINATION_ID = 'congress';

export const DESTINATIONS: { id: string; name: string; lon: number; lat: number }[] = [
  { id: CONGRESS_DESTINATION_ID, name: 'Congress & 7th', lon: -97.7424606, lat: 30.2689964 },
  { id: 'airport', name: 'Austin-Bergstrom', lon: -97.67, lat: 30.197 },
  { id: 'roundrock', name: 'Round Rock', lon: -97.678, lat: 30.508 },
];

/** Resolve a phone destination id; unknown ids fall back to Congress & 7th. */
export function destinationById(id: string): (typeof DESTINATIONS)[number] {
  return DESTINATIONS.find((item) => item.id === id) ?? DESTINATIONS[0];
}

export function hasSimulatedRoute(destinationId: string): boolean {
  return destinationId === CONGRESS_DESTINATION_ID;
}

export function rideReadout(remainingMeters: number, paused: boolean): string {
  const meters = Math.max(0, remainingMeters);
  const distance = `${(meters / 1000).toFixed(2)} km remaining`;
  const seconds = Math.ceil(meters / 12);
  return paused ? `Paused · ${distance}` : `~${seconds} sec · ${distance}`;
}

export function routeMapPoint(x: number, z: number, overview: boolean): [number, number] {
  if (overview) return [140 + x * 0.0078, 122 + z * 0.0078];
  return [140 + (x - 165) * 0.29, 122 + (z + 300) * 0.29];
}

export function pointInRing(lon: number, lat: number, ring: readonly (readonly [number, number])[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const intersect = (yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Seated eye in glTF space (Y up, nose −Z). The dash tops out near y = 0.85,
 * so the look point clears the dash (about y = 0.85) and goes out the windshield.
 */
export const CABIN_EYE = { x: 0, y: 1.02, z: 0.18 } as const;
export const CABIN_LOOK = { x: 0, y: 0.78, z: -8 } as const;

/** The curb door opens once the cab has stopped, and stays open until the rider buckles. */
export function doorTarget(phase: string, _elapsed: number, belted: boolean, doorRequested: boolean, atCurb = false): number {
  if (phase === 'pickup' || (phase === 'boarded' && !belted) || (phase === 'dispatch' && atCurb)) return 1;
  if ((phase === 'arrived' || phase === 'exited') && doorRequested) return 1;
  return 0;
}

/** Drop a stale "open the door" request when the rider is not at a curb stop. */
export function keepDoorRequest(phase: string, requested: boolean): boolean {
  if (phase === 'ride' || phase === 'explore' || phase === 'dispatch' || phase === 'complete') return false;
  return requested;
}

/** Linear stroke. Reduced motion snaps. Closing from open takes DOOR_STROKE_S. */
export function stepDoor(open: number, target: number, dt: number, snap: boolean): number {
  const clamped = Math.min(1, Math.max(0, open));
  const goal = Math.min(1, Math.max(0, target));
  if (snap) return goal;
  const step = Math.max(0, dt) / DOOR_STROKE_S;
  if (goal >= clamped) return Math.min(goal, clamped + step);
  return Math.max(goal, clamped - step);
}

export function blinkLit(time: number): boolean {
  const on = Math.round(BLINK_ON_S * 1000);
  const period = on + Math.round(BLINK_OFF_S * 1000);
  const ms = Math.round(time * 1000);
  const wrapped = ((ms % period) + period) % period;
  return wrapped < on;
}

/** Radians added to the local +X axle. Negative X rolls a nose-forward (-Z) car ahead. */
export function wheelRoll(speed: number, dt: number, radius = TIRE_RADIUS_M): number {
  if (speed === 0 || dt === 0) return 0;
  return -speed * dt / radius;
}

/** Positive steer is a left turn (positive yaw). Positive curbRate is a pull toward the right curb. */
export function steerTarget(yawRate: number, curbRate: number, speed: number): number {
  if (speed <= 0.45) return 0;
  const fromYaw = Math.min(0.42, Math.max(-0.42, yawRate * 0.16));
  const fromCurb = Math.min(0.28, Math.max(-0.28, -curbRate * 0.4));
  return Math.min(0.45, Math.max(-0.45, fromYaw + fromCurb));
}

/** Centre-out running-light scale. Segment 1 is the centre, 6 is the outer end. */
export function wakeSegmentScale(segment: number, time: number, delay = 0): number {
  const index = Math.min(6, Math.max(1, segment));
  const start = delay + (index - 1) * 0.12;
  const t = (time - start) / 0.2;
  if (t <= 0) return 0.001;
  if (t >= 1) return 1;
  const smooth = t * t * (3 - 2 * t);
  return 0.001 + 0.999 * smooth;
}

const TURN_HOLD_S = 2.4;

/** Keep a blinker lit through a short lane-change, then let it go. Hazards clear it. */
export function holdTurn(turn: TurnSignal, held: TurnSignal, remaining: number, dt: number, hazard: boolean): { turn: TurnSignal; held: TurnSignal; remaining: number } {
  if (hazard) return { turn: 'none', held: 'none', remaining: 0 };
  if (turn !== 'none') return { turn, held: turn, remaining: TURN_HOLD_S };
  const left = remaining - Math.max(0, dt);
  if (left > 0 && held !== 'none') return { turn: held, held, remaining: left };
  return { turn: 'none', held: 'none', remaining: 0 };
}

export function shouldWake(prev: string, next: string): boolean {
  if (!next || prev === next) return false;
  return next === 'dispatch' || next === 'pickup' || next === 'arrived';
}

export type TurnSignal = 'left' | 'right' | 'none';

export type VehicleCues = {
  phase: string;
  speed: number;
  accel: number;
  yawRate: number;
  curbRate: number;
};

export type VehicleSignals = {
  match: boolean;
  pickup: boolean;
  hazard: boolean;
  brake: boolean;
  turn: TurnSignal;
};

export function vehicleSignals(cues: VehicleCues): VehicleSignals {
  const hazard = cues.phase === 'pickup' || cues.phase === 'boarded' || cues.phase === 'arrived' || cues.phase === 'exited';
  const pickup = cues.phase === 'pickup' || cues.phase === 'boarded';
  const match = cues.phase === 'dispatch';
  const brake = cues.accel < -0.75 && cues.speed > 0.35;
  let turn: TurnSignal = 'none';
  if (!hazard && cues.speed > 0.45) {
    // A curb pull is the lane change. It wins over the avenue's small heading wobble.
    if (cues.curbRate > 0.04) turn = 'right';
    else if (cues.curbRate < -0.04) turn = 'left';
    else if (cues.yawRate > 0.05) turn = 'left';
    else if (cues.yawRate < -0.05) turn = 'right';
  }
  return { match, pickup, hazard, brake, turn };
}

export function isQuality(value: string): value is Quality {
  return (QUALITY_ORDER as readonly string[]).includes(value);
}

export function isQualityMode(value: string): value is QualityMode {
  return value === 'auto' || isQuality(value);
}

export function graphicsFor(quality: Quality, overrides?: Partial<GraphicsToggles> | null): GraphicsToggles {
  return { ...PRESET_GRAPHICS[quality], ...(overrides ?? {}) };
}

export function scoreHardware(profile: HardwareProfile): number {
  if (profile.software) return 0;
  let score = 40;
  const gpu = (profile.gpu || '').toLowerCase();
  if (/nvidia|geforce|rtx|radeon rx|arc a7|apple m[1-9]|metal/i.test(gpu)) score += 28;
  else if (/rtx 40|rtx 50|rx 7|rx 9|m[234] (pro|max|ultra)/i.test(gpu)) score += 36;
  else if (/iris|uhd|hd graphics|adreno|mali|xclipse|apple gpu|powervr/i.test(gpu)) score += 4;
  else if (/intel/i.test(gpu)) score += 6;
  const mem = profile.deviceMemory ?? 0;
  if (mem > 0 && mem <= 4) score -= 18;
  else if (mem >= 16) score += 16;
  else if (mem >= 8) score += 8;
  const cores = profile.cores ?? 0;
  if (cores > 0 && cores <= 4) score -= 8;
  else if (cores >= 12) score += 10;
  else if (cores >= 8) score += 5;
  if (profile.coarse) score -= 18;
  const pixels = (profile.width ?? 1280) * (profile.height ?? 720) * (profile.dpr ?? 1);
  if (pixels > 8_000_000) score -= 10;
  else if (pixels < 1_200_000) score -= 6;
  return Math.max(0, Math.min(100, score));
}

export function autoQualityPreset(profile: HardwareProfile): Quality {
  if (profile.software) return 'low';
  if (profile.coarse && (profile.deviceMemory ?? 8) <= 4) return 'low';
  const score = scoreHardware(profile);
  if (score < 28) return 'low';
  if (score < 52) return 'medium';
  if (score < 78) return 'high';
  return 'ultra';
}

export function defaultQuality(flags: HardwareProfile): Quality {
  return autoQualityPreset(flags);
}

export function pixelRatioFor(dpr: number, quality: Quality, flags: { software: boolean; coarse: boolean }, scale = PRESET_GRAPHICS[quality].pixelScale): number {
  if (flags.software || quality === 'low') return 1;
  const cap = flags.coarse
    ? quality === 'ultra' ? 1.25 : quality === 'high' ? 1.15 : 1.1
    : scale;
  return Math.min(Math.max(dpr, 1), cap);
}

export function shadowMapSize(quality: Quality, coarse: boolean): number {
  if (quality === 'low') return 0;
  if (coarse) return quality === 'medium' ? 512 : 1024;
  return PRESET_GRAPHICS[quality].shadowSize;
}

export function shadowCascades(quality: Quality): number {
  return PRESET_GRAPHICS[quality].cascades;
}

/** The glTF has no baked shadow. The contact disc stands in until a shadow map is on. */
export function showContactDisc(shadows: boolean): boolean {
  return !shadows;
}

export function resolvedQuality(mode: QualityMode, profile: HardwareProfile): Quality {
  return mode === 'auto' ? autoQualityPreset(profile) : mode;
}

/** `?preset=high&force=1` renders that preset even when WebGL is SwiftShader. */
export function forcedQuality(search: string): Quality | null {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  if (params.get('force') !== '1') return null;
  const preset = params.get('preset');
  if (!preset || !isQuality(preset)) return null;
  return preset;
}

export type SkyMode = 'day' | 'evening';

/** `?sky=evening` (or `golden`) swaps in the golden-hour PureSky HDRI. */
export function skyModeFromSearch(search: string): SkyMode {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const sky = params.get('sky');
  if (sky === 'evening' || sky === 'golden') return 'evening';
  return 'day';
}

/** Low keeps the 1K day sky; Medium+ use 2K. Evening stays on the bundled 1K PureSky. */
export function hdriFileFor(quality: Quality, sky: SkyMode): string {
  if (sky === 'evening') return 'evening_road_01_puresky_1k.hdr';
  if (quality === 'low') return 'kloofendal_overcast_puresky_1k.hdr';
  return 'kloofendal_overcast_puresky_2k.hdr';
}

/**
 * WebGPU preference from the URL.
 * `?webgpu=1` / `true` / `on` requests it; `?webgpu=0` / `false` / `off` forces WebGL.
 * Absent → fall through to the stored preference (default auto-on).
 */
export function webgpuQueryPreference(search: string): boolean | null {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const raw = params.get('webgpu');
  if (raw === '1' || raw === 'true' || raw === 'on') return true;
  if (raw === '0' || raw === 'false' || raw === 'off') return false;
  return null;
}

export type StreetBudget = {
  movingCars: number;
  parked: number;
  peds: number;
  treeStride: number;
  scans: boolean;
  /** Max distance from Congress hubs for any street prop. */
  propFar: number;
  /** Within this radius of a hub, High/Ultra uses Poly Haven furniture; beyond it Kenney stays. */
  propNear: number;
  /** Cap on unique Poly Haven furniture (bench/hydrant/trash) near hubs. */
  furnitureNearCap: number;
  /** Procedural limestone/brick/glass bay modules on Congress hero frontages. */
  facadeModules: number;
  /** Poly Haven apartment-facade LOD placements (High/Ultra only). */
  facadeScans: number;
  /** Poly Haven fire-escape LOD placements (High/Ultra only). */
  fireEscapes: number;
};

export function streetBudget(quality: Quality): StreetBudget {
  switch (quality) {
    case 'low':
      return { movingCars: 4, parked: 6, peds: 5, treeStride: 72, scans: false, propFar: 70, propNear: 0, furnitureNearCap: 0, facadeModules: 0, facadeScans: 0, fireEscapes: 0 };
    case 'medium':
      return { movingCars: 7, parked: 10, peds: 10, treeStride: 48, scans: false, propFar: 130, propNear: 40, furnitureNearCap: 10, facadeModules: 6, facadeScans: 0, fireEscapes: 0 };
    case 'high':
      return { movingCars: 10, parked: 14, peds: 18, treeStride: 36, scans: true, propFar: 210, propNear: 55, furnitureNearCap: 28, facadeModules: 10, facadeScans: 3, fireEscapes: 4 };
    case 'ultra':
      return { movingCars: 12, parked: 16, peds: 22, treeStride: 28, scans: true, propFar: 280, propNear: 70, furnitureNearCap: 40, facadeModules: 14, facadeScans: 5, fireEscapes: 6 };
    default: {
      const _never: never = quality;
      return _never;
    }
  }
}

export function lodFar(lod: LodBand): number {
  switch (lod) {
    case 'near': return 70;
    case 'mid': return 130;
    case 'far': return 260;
    default: {
      const _never: never = lod;
      return _never;
    }
  }
}

export function emptyAdaptState(): AdaptState {
  return { slowWindows: 0, fastWindows: 0, cooldown: 0 };
}

export function adaptQuality(current: Quality, avgDt: number, state: AdaptState): { preset: Quality; state: AdaptState; changed: 'up' | 'down' | null } {
  const nextState: AdaptState = { ...state, cooldown: Math.max(0, state.cooldown - 1) };
  if (nextState.cooldown > 0) return { preset: current, state: nextState, changed: null };
  const index = QUALITY_ORDER.indexOf(current);
  const slow = avgDt > 0.022;
  const fast = avgDt < 0.0135;
  if (slow) {
    nextState.slowWindows += 1;
    nextState.fastWindows = 0;
    if (nextState.slowWindows >= 2 && index > 0) {
      return { preset: QUALITY_ORDER[index - 1], state: { slowWindows: 0, fastWindows: 0, cooldown: 4 }, changed: 'down' };
    }
  } else if (fast) {
    nextState.fastWindows += 1;
    nextState.slowWindows = 0;
    if (nextState.fastWindows >= 4 && index < QUALITY_ORDER.length - 1) {
      return { preset: QUALITY_ORDER[index + 1], state: { slowWindows: 0, fastWindows: 0, cooldown: 6 }, changed: 'up' };
    }
  } else {
    nextState.slowWindows = 0;
    nextState.fastWindows = 0;
  }
  return { preset: current, state: nextState, changed: null };
}

export function parseGraphicsStore(raw: string | null): StoredGraphics | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as Partial<StoredGraphics>;
    if (data.v !== 1 || typeof data.mode !== 'string' || !isQualityMode(data.mode)) return null;
    const overrides = data.overrides && typeof data.overrides === 'object' ? sanitizeOverrides(data.overrides) : undefined;
    const webgpu = typeof data.webgpu === 'boolean' ? data.webgpu : undefined;
    return { v: 1, mode: data.mode, overrides, webgpu };
  } catch {
    return null;
  }
}

function sanitizeOverrides(raw: Partial<GraphicsToggles>): Partial<GraphicsToggles> | undefined {
  const next: Partial<GraphicsToggles> = {};
  if (typeof raw.pixelScale === 'number' && Number.isFinite(raw.pixelScale)) next.pixelScale = Math.min(2, Math.max(0.5, raw.pixelScale));
  if (typeof raw.shadows === 'boolean') next.shadows = raw.shadows;
  if (typeof raw.shadowSize === 'number' && [0, 512, 1024, 1536, 2048, 4096].includes(raw.shadowSize)) next.shadowSize = raw.shadowSize;
  if (typeof raw.cascades === 'number' && raw.cascades >= 0 && raw.cascades <= 4) next.cascades = Math.floor(raw.cascades);
  if (raw.reflections === 'off' || raw.reflections === 'ibl' || raw.reflections === 'probe' || raw.reflections === 'ssr') next.reflections = raw.reflections;
  if (raw.lod === 'near' || raw.lod === 'mid' || raw.lod === 'far') next.lod = raw.lod;
  if (typeof raw.aa === 'boolean') next.aa = raw.aa;
  if (typeof raw.post === 'boolean') next.post = raw.post;
  if (raw.textures === 'low' || raw.textures === 'high') next.textures = raw.textures;
  return Object.keys(next).length ? next : undefined;
}

/** Cap speed for a blocker. Never raises the requested speed. */
export function blockedSpeed(want: number, stop: boolean, stopDist: number): number {
  if (!stop) return want;
  const stopping = Math.sqrt(Math.max(0, 2 * 3.4 * Math.max(0, stopDist - 3.5)));
  return Math.min(want, stopping);
}

export type PedState = { crossing: boolean; t: number; dist: number };

export function stepPedestrian(
  state: PedState,
  input: { dt: number; cabDist: number; red: boolean; nearCross: boolean; wantStart: boolean; routeLength: number; direction?: 1 | -1 },
): PedState & { sideFlip: boolean } {
  let crossing = state.crossing;
  let t = state.t;
  let dist = state.dist;
  let sideFlip = false;
  const gap = Math.abs(dist - input.cabDist);
  if (input.nearCross && input.red && !crossing && input.wantStart && gap > 22) {
    crossing = true;
    t = 0;
  }
  if (crossing) {
    // Step back to the sidewalk instead of standing in the cab's lane.
    if (gap < 10 && t < 0.45) {
      crossing = false;
      t = 0;
    } else {
      const rate = gap < 8 ? 3.4 : 1.35;
      t += input.dt * rate / 16;
      if (t > 1) {
        crossing = false;
        t = 0;
        sideFlip = true;
      }
    }
  } else {
    const direction = input.direction === -1 ? -1 : 1;
    dist += 1.15 * input.dt * direction;
    if (direction > 0 && dist > input.routeLength - 8) dist = 8;
    if (direction < 0 && dist < 8) dist = input.routeLength - 8;
  }
  return { crossing, t, dist, sideFlip };
}

export function togglePhone(phase: string, visible: boolean): { visible: boolean; ignored: boolean } {
  if (phase === 'ride') return { visible, ignored: true };
  return { visible: !visible, ignored: false };
}

function isPhase(value: string): value is RestorablePhase {
  return (RESTORABLE as readonly string[]).includes(value);
}

export function parseSnapshot(raw: string | null): RideSnapshot | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as Partial<RideSnapshot>;
    if (data.v !== 1 || typeof data.phase !== 'string' || !isPhase(data.phase)) return null;
    if (typeof data.distance !== 'number' || !Number.isFinite(data.distance)) return null;
    const destinationId = data.destinationId ?? CONGRESS_DESTINATION_ID;
    if (!hasSimulatedRoute(destinationId)) return null;
    const temperature = typeof data.temperature === 'number' ? Math.min(28, Math.max(16, data.temperature)) : 21;
    return {
      v: 1,
      phase: data.phase,
      distance: data.distance,
      belted: !!data.belted,
      paused: !!data.paused,
      temperature,
      muted: !!data.muted,
      destinationId,
      phoneVisible: data.phoneVisible !== false,
    };
  } catch {
    return null;
  }
}

export function snapshotKey(phase: string): boolean {
  return isPhase(phase);
}

/** Phone copy while the cab is still driving to the curb. */
export function arrivalCopy(meters: number): string {
  if (meters < 8) return 'At the curb';
  if (meters < 40) return 'Arriving now';
  return `${Math.max(1, Math.round(meters))} m away`;
}

/** Road-noise level from speed. Silent when stopped, capped so it stays under the UI. */
export function roadLevel(speed: number): number {
  const moving = Math.max(0, speed);
  return Math.min(0.04, (moving / 13.4) * 0.032);
}

/** HUD gear letter. Drive whenever the cab is rolling; Park when stopped or paused. */
export function gearLabel(speedMps: number, paused = false): 'D' | 'P' {
  return !paused && speedMps > 0.2 ? 'D' : 'P';
}

export function signalOffset(index: number): number {
  return Math.max(0, index) * 7;
}

/** Top→bottom US traffic-head lens colors (red, yellow, green). */
export const TRAFFIC_LENS_RGB = [0xff3b30, 0xf0c43a, 0x32d46a] as const;

export type SignalPhase = 'green' | 'yellow' | 'red';

export function lightAt(time: number, offset = 0): SignalPhase {
  const cycle = 22;
  const t = ((time + offset) % cycle + cycle) % cycle;
  if (t < 12) return 'green';
  if (t < 15) return 'yellow';
  return 'red';
}

export function nearestCrossingIndex(distance: number, crossings: readonly number[]): number {
  let nearest = -1;
  let nearestGap = 6;
  for (let index = 0; index < crossings.length; index++) {
    const gap = Math.abs(distance - crossings[index]);
    if (gap < nearestGap) {
      nearest = index;
      nearestGap = gap;
    }
  }
  return nearest;
}

/** Which lens index lights for a phase (0 top / red, 1 mid / yellow, 2 bottom / green). */
export function litLensIndex(phase: SignalPhase): 0 | 1 | 2 {
  switch (phase) {
    case 'red':
      return 0;
    case 'yellow':
      return 1;
    case 'green':
      return 2;
    default: {
      const _exhaustive: never = phase;
      return _exhaustive;
    }
  }
}

export function npcHeading(routeHeading: number, against: boolean): number {
  return against ? routeHeading + Math.PI : routeHeading;
}

/** Smallest signed turn from `from` to `to` in (−π, π]. */
export function shortestAngleDelta(from: number, to: number): number {
  let delta = to - from;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;
  return delta;
}

/**
 * Exponential yaw damp. Snaps when the error is huge (teleports / mode changes)
 * so polyline-joint wobble is smoothed without fighting wrap resets.
 */
export function dampAngle(current: number, to: number, dt: number, lambda = 10, snapRad = 0.9): number {
  const delta = shortestAngleDelta(current, to);
  if (Math.abs(delta) >= snapRad) return to;
  const t = 1 - Math.exp(-lambda * Math.max(0, dt));
  return current + delta * t;
}

export type TrafficStep = {
  dist: number;
  speed: number;
  dt: number;
  against: boolean;
  routeLength: number;
  cabDist: number;
};

/** Advance one NPC. With-traffic cars wrap to the south; oncoming cars wrap to the north, clear of the cab. */
export function stepTrafficDist(input: TrafficStep): number {
  const dir = input.against ? -1 : 1;
  let dist = input.dist + dir * Math.max(0, input.speed) * Math.max(0, input.dt);
  const span = Math.max(20, input.routeLength);
  if (!input.against && dist > span + 30) {
    dist = 10;
    if (Math.abs(dist - input.cabDist) < 18) dist = Math.max(8, input.cabDist - 24);
  }
  if (input.against && dist < -10) {
    dist = span - 12;
    if (Math.abs(dist - input.cabDist) < 18) dist = Math.min(span - 8, input.cabDist + 24);
  }
  return dist;
}

/** Brake and pull away over time instead of snapping to a full stop. */
export function easeVehicleSpeed(current: number, target: number, dt: number): number {
  const goal = Math.max(0, target);
  const rate = goal + 0.2 >= current ? 3.4 : 8;
  const step = Math.min(rate * Math.max(0, dt), Math.abs(goal - current));
  if (step === 0) return current;
  return current + Math.sign(goal - current) * step;
}
