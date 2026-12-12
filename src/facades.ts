import * as THREE from 'three';
import type { StreetAssets } from './assets';
import type { Quality } from './logic';

export type HeroFrontage = {
  x: number;
  z: number;
  yaw: number;
  length: number;
  height: number;
  kind: 'face' | 'side';
  seed: number;
};

/** Congress south hub (pickup) and downtown hub used for hero dressing. */
export const HERO_SOUTH = { x: 80, z: -20 };
export const HERO_DOWNTOWN = { x: 165, z: -300 };

export function nearCongressHero(x: number, z: number, radiusSouth = 150, radiusDowntown = 120) {
  const ds = (x - HERO_SOUTH.x) ** 2 + (z - HERO_SOUTH.z) ** 2;
  const dd = (x - HERO_DOWNTOWN.x) ** 2 + (z - HERO_DOWNTOWN.z) ** 2;
  return ds < radiusSouth * radiusSouth || dd < radiusDowntown * radiusDowntown;
}

/**
 * Collect building-edge frontages for modular kits and Poly Haven LODs.
 * Outward normal faces away from the footprint centroid so modules sit on walls, not sidewalk.
 */
export function collectHeroFrontages(
  pts: THREE.Vector2[],
  height: number,
  seed: number,
  into: HeroFrontage[],
) {
  if (pts.length < 3 || height < 6) return;
  const center = new THREE.Vector2();
  for (const p of pts) center.add(p);
  center.multiplyScalar(1 / pts.length);
  if (!nearCongressHero(center.x, center.y)) return;

  for (let e = 1; e < pts.length; e++) {
    const a = pts[e - 1];
    const b = pts[e];
    const length = a.distanceTo(b);
    if (length < 9 || length > 56) continue;
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const along = b.clone().sub(a).normalize();
    // Edge normal in XZ (y of Vector2); flip so it points outward from centroid.
    let nx = -along.y;
    let nz = along.x;
    const toMid = mid.clone().sub(center);
    if (nx * toMid.x + nz * toMid.y < 0) {
      nx = -nx;
      nz = -nz;
    }
    const yaw = Math.atan2(nx, nz);
    // Prefer edges that face roughly toward Congress (west/east of avenue axis).
    const towardAvenue = Math.abs(nx) > 0.35 || Math.abs(mid.x - 80) < 40;
    const kind: HeroFrontage['kind'] = towardAvenue && length >= 12 ? 'face' : 'side';
    into.push({
      x: mid.x + nx * 0.55,
      z: mid.y + nz * 0.55,
      yaw,
      length,
      height: Math.min(height, 42),
      kind,
      seed: seed + e * 17,
    });
  }
}

function moduleBay(width: number, height: number, depth: number, material: THREE.Material) {
  const group = new THREE.Group();
  const panel = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
  panel.position.set(0, height / 2, 0);
  panel.castShadow = true;
  panel.receiveShadow = true;
  group.add(panel);
  // Cornice lip
  const cornice = new THREE.Mesh(new THREE.BoxGeometry(width + 0.15, 0.22, depth + 0.35), material);
  cornice.position.set(0, height + 0.05, 0.08);
  cornice.castShadow = true;
  group.add(cornice);
  // Pier strips
  for (const side of [-1, 1]) {
    const pier = new THREE.Mesh(new THREE.BoxGeometry(0.22, height, depth + 0.12), material);
    pier.position.set(side * (width / 2 - 0.08), height / 2, 0.04);
    pier.castShadow = true;
    group.add(pier);
  }
  return group;
}

function glassCurtainBay(width: number, height: number, depth: number, mullion: THREE.Material, glass: THREE.Material) {
  const group = new THREE.Group();
  const pane = new THREE.Mesh(new THREE.BoxGeometry(width * 0.92, height * 0.9, depth * 0.4), glass);
  pane.position.set(0, height / 2, 0);
  pane.castShadow = true;
  group.add(pane);
  const cols = 3;
  for (let i = 0; i <= cols; i++) {
    const x = -width / 2 + (i / cols) * width;
    const mull = new THREE.Mesh(new THREE.BoxGeometry(0.12, height, depth + 0.08), mullion);
    mull.position.set(x, height / 2, 0.02);
    group.add(mull);
  }
  const rows = Math.max(2, Math.round(height / 3.3));
  for (let r = 0; r <= rows; r++) {
    const y = (r / rows) * height;
    const rail = new THREE.Mesh(new THREE.BoxGeometry(width, 0.1, depth + 0.06), mullion);
    rail.position.set(0, y, 0.02);
    group.add(rail);
  }
  return group;
}

/**
 * Procedural limestone / brick / glass curtain kits on Congress hero frontages.
 * Cheap Instanced-like clones; no photogrammetry bytes.
 */
export function placeModularFacadeKits(
  parent: THREE.Object3D,
  frontages: HeroFrontage[],
  materials: {
    limestone: THREE.Material;
    brick: THREE.Material;
    mullion: THREE.Material;
    glass: THREE.Material;
  },
  budget: number,
) {
  if (budget < 1 || !frontages.length) return 0;
  const faces = frontages
    .filter((f) => f.kind === 'face' && f.height >= 8 && f.length >= 10)
    .sort((a, b) => a.seed - b.seed)
    .slice(0, budget);

  let placed = 0;
  for (const face of faces) {
    const floors = Math.max(2, Math.min(5, Math.floor(face.height / 3.4)));
    const bayW = Math.min(4.2, face.length / 3);
    const bayH = Math.min(3.5, face.height / floors);
    const style = face.seed % 3;
    const along = new THREE.Vector2(Math.sin(face.yaw), Math.cos(face.yaw));
    const count = Math.max(2, Math.min(5, Math.floor(face.length / bayW)));
    for (let i = 0; i < count; i++) {
      const t = (i + 0.5) / count - 0.5;
      const x = face.x + along.x * t * (face.length - bayW);
      const z = face.z + along.y * t * (face.length - bayW);
      for (let floor = 0; floor < floors; floor++) {
        if (placed >= budget * 6) return placed;
        let bay: THREE.Object3D;
        if (style === 2 && floor > 0) {
          bay = glassCurtainBay(bayW * 0.95, bayH * 0.92, 0.55, materials.mullion, materials.glass);
        } else if (style === 1) {
          bay = moduleBay(bayW * 0.95, bayH * 0.9, 0.7, materials.brick);
        } else {
          bay = moduleBay(bayW * 0.95, bayH * 0.9, 0.75, materials.limestone);
        }
        bay.position.set(x, floor * bayH + 0.15, z);
        bay.rotation.y = face.yaw;
        parent.add(bay);
        placed += 1;
      }
    }
  }
  return placed;
}

/** Poly Haven facade + fire-escape LODs, building-attached only (High/Ultra). */
export async function placeHeroFacadeScans(
  parent: THREE.Object3D,
  assets: StreetAssets,
  frontages: HeroFrontage[],
  quality: Quality,
  budget: { facades: number; escapes: number },
) {
  if (quality !== 'high' && quality !== 'ultra') return { facades: 0, escapes: 0 };
  if (budget.facades < 1 && budget.escapes < 1) return { facades: 0, escapes: 0 };
  await assets.ensureHeroes();

  const faces = frontages
    .filter((f) => f.kind === 'face' && f.length >= 16 && f.height >= 9)
    .sort((a, b) => Math.abs(a.x - HERO_SOUTH.x) + Math.abs(a.z - HERO_SOUTH.z) - (Math.abs(b.x - HERO_SOUTH.x) + Math.abs(b.z - HERO_SOUTH.z)))
    .slice(0, budget.facades);

  function pinToWall(model: THREE.Object3D, x: number, z: number, yaw: number, inset: number) {
    model.position.set(0, 0, 0);
    model.rotation.y = yaw;
    model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model);
    model.position.set(x - Math.sin(yaw) * inset, -box.min.y + 0.04, z - Math.cos(yaw) * inset);
  }

  let facadeCount = 0;
  for (const face of faces) {
    const model = assets.spawnHero('facade', 1);
    if (!model) continue;
    // Source LOD is ~51.5 m wide × 17 m tall. Fit to frontage, keep depth flush to wall.
    const srcW = 51.5;
    const srcH = 17;
    const scaleX = Math.min(1.05, Math.max(0.22, face.length / srcW));
    const scaleY = Math.min(1.1, Math.max(0.35, (Math.min(face.height, 22) * 0.92) / srcH));
    const scale = Math.min(scaleX, scaleY);
    model.scale.set(scale, scale, scale * 0.85);
    model.rotation.y = face.yaw;
    pinToWall(model, face.x, face.z, face.yaw, 0.4);
    model.userData.facadeScan = true;
    parent.add(model);
    facadeCount += 1;
  }

  const sides = frontages
    .filter((f) => f.kind === 'side' && f.height >= 10 && f.length >= 8)
    .sort((a, b) => a.seed - b.seed)
    .slice(0, budget.escapes);

  let escapeCount = 0;
  for (const side of sides) {
    const model = assets.spawnHero('escape', 1);
    if (!model) continue;
    // Source LOD ~6.7 × 9.8 × 1.4 m.
    const scale = Math.min(1.15, Math.max(0.55, Math.min(side.height, 14) / 10));
    model.scale.setScalar(scale);
    model.rotation.y = side.yaw;
    pinToWall(model, side.x, side.z, side.yaw, 0.25);
    model.userData.escapeScan = true;
    parent.add(model);
    escapeCount += 1;
  }

  return { facades: facadeCount, escapes: escapeCount };
}
