import * as THREE from 'three';
import { CAPITOL } from './geo';

type Feature = { name?: string; height?: number; coordinates: number[][] };
type MapData = { buildings?: Feature[] };

const point = (p: number[]) => new THREE.Vector2((p[0] + 97.745) * 96100, -(p[1] - 30.264) * 111320);

function centroid(coords: number[][]) {
  let x = 0;
  let z = 0;
  for (const c of coords) {
    const p = point(c);
    x += p.x;
    z += p.y;
  }
  return { x: x / coords.length, z: z / coords.length };
}

function addBox(
  parent: THREE.Object3D,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  material: THREE.Material,
  rotationY = 0,
) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  mesh.rotation.y = rotationY;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

/**
 * Readable skyline LODs for Capitol / Frost / Independent / Austonian.
 * Still geometric stand-ins, not photogrammetry — but silhouettes match the landmarks.
 */
export function dressLandmarkLods(parent: THREE.Object3D, data: MapData) {
  const named = new Map<string, Feature>();
  for (const b of data.buildings || []) if (b.name) named.set(b.name, b);

  dressFrost(parent, named.get('Frost Bank Tower'));
  dressIndependent(parent, named.get('The Independent'));
  dressAustonian(parent, named.get('The Austonian'));
  dressCapitol(parent);
}

function dressFrost(parent: THREE.Object3D, frost?: Feature) {
  if (!frost) return;
  const c = centroid(frost.coordinates);
  const h = frost.height || 157;
  const glass = new THREE.MeshPhysicalMaterial({
    color: 0xb7d0d2,
    metalness: 0.62,
    roughness: 0.08,
    transparent: true,
    opacity: 0.88,
    envMapIntensity: 1.45,
    clearcoat: 1,
    clearcoatRoughness: 0.12,
  });
  const lit = new THREE.MeshStandardMaterial({
    color: 0xf0d2a0,
    emissive: 0xffb45a,
    emissiveIntensity: 0.65,
    roughness: 0.42,
  });
  const frame = new THREE.MeshStandardMaterial({ color: 0xd8dde0, metalness: 0.35, roughness: 0.38 });

  // Owl-eye sail: two offset glass planes meeting at a keel, with a lit collar.
  const sailL = new THREE.Mesh(new THREE.BoxGeometry(22, 48, 3.2), glass);
  sailL.position.set(c.x - 7, h + 22, c.z);
  sailL.rotation.set(0, 0.18, -0.32);
  sailL.castShadow = true;
  parent.add(sailL);
  const sailR = new THREE.Mesh(new THREE.BoxGeometry(22, 48, 3.2), glass);
  sailR.position.set(c.x + 9, h + 24, c.z + 2);
  sailR.rotation.set(0, -0.22, 0.28);
  sailR.castShadow = true;
  parent.add(sailR);
  addBox(parent, c.x + 1, h + 8, c.z, 18, 6, 18, frame);
  const collar = new THREE.Mesh(new THREE.TorusGeometry(14, 0.85, 8, 6), lit);
  collar.rotation.x = Math.PI / 2;
  collar.rotation.z = Math.PI / 4;
  collar.position.set(c.x, h + 2.2, c.z);
  parent.add(collar);
  addBox(parent, c.x + 6, h + 42, c.z - 1, 4.5, 28, 4.5, glass, 0.4);
}

function dressIndependent(parent: THREE.Object3D, independent?: Feature) {
  if (!independent) return;
  const c = centroid(independent.coordinates);
  const h = independent.height || 209;
  const slab = new THREE.MeshStandardMaterial({ color: 0xd5ddd8, roughness: 0.38, metalness: 0.28 });
  const glass = new THREE.MeshPhysicalMaterial({
    color: 0xa8bcc0,
    metalness: 0.7,
    roughness: 0.1,
    transparent: true,
    opacity: 0.78,
    envMapIntensity: 1.5,
  });
  // Stacked, alternating slabs read as the Independent's offset volumes.
  for (let i = 0; i < 10; i++) {
    const y = h * (0.42 + i * 0.052);
    const shift = (i % 2 === 0 ? 1 : -1) * (6 + (i % 3) * 2.4);
    const depth = 18 + (i % 2) * 4;
    addBox(parent, c.x + shift, y, c.z, 26 - i * 0.4, Math.max(3.2, h * 0.028), depth, i % 3 === 0 ? glass : slab, 0.12 + i * 0.02);
  }
  addBox(parent, c.x, h + 4, c.z, 14, 10, 14, glass);
}

function dressAustonian(parent: THREE.Object3D, austonian?: Feature) {
  if (!austonian) return;
  const c = centroid(austonian.coordinates);
  const h = austonian.height || 190;
  const glass = new THREE.MeshPhysicalMaterial({
    color: 0xd0d6d4,
    metalness: 0.55,
    roughness: 0.12,
    envMapIntensity: 1.6,
    clearcoat: 0.8,
    clearcoatRoughness: 0.15,
  });
  const tip = new THREE.MeshStandardMaterial({ color: 0xe4e8e6, metalness: 0.4, roughness: 0.28 });
  // Cylindrical crown + tapered tip — readable from Congress chase.
  const drum = new THREE.Mesh(new THREE.CylinderGeometry(9.5, 11.5, 22, 16), glass);
  drum.position.set(c.x, h + 8, c.z);
  drum.castShadow = true;
  parent.add(drum);
  const cone = new THREE.Mesh(new THREE.ConeGeometry(4.2, 26, 10), tip);
  cone.position.set(c.x, h + 28, c.z);
  cone.castShadow = true;
  parent.add(cone);
  addBox(parent, c.x, h + 1.5, c.z, 16, 3, 16, tip);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    addBox(parent, c.x + Math.cos(a) * 10.2, h + 8, c.z + Math.sin(a) * 10.2, 0.55, 18, 0.55, tip);
  }
}

function dressCapitol(parent: THREE.Object3D) {
  const granite = new THREE.MeshStandardMaterial({ color: 0xd7b09a, roughness: 0.78 });
  const domeMat = new THREE.MeshStandardMaterial({
    color: 0xc45c52,
    roughness: 0.68,
    metalness: 0.08,
    emissive: 0x4a2824,
    emissiveIntensity: 0.1,
  });
  const statueMat = new THREE.MeshStandardMaterial({ color: 0xf6f1e8, roughness: 0.48 });
  const ribMat = new THREE.MeshStandardMaterial({
    color: 0xf3e4d4,
    roughness: 0.5,
    emissive: 0xc48a74,
    emissiveIntensity: 0.18,
  });
  const cap = point([CAPITOL.lon, CAPITOL.lat]);
  const cx = cap.x;
  const cz = cap.y;

  // Cruciform massing: central block, south portico, east/west wings.
  addBox(parent, cx, 22, cz, 118, 44, 78, granite);
  addBox(parent, cx, 28, cz + 48, 52, 54, 28, granite);
  for (let i = -5; i <= 5; i++) addBox(parent, cx + i * 4.6, 26, cz + 64, 1.5, 42, 1.5, granite);
  const pediment = new THREE.Mesh(new THREE.ConeGeometry(30, 14, 4), granite);
  pediment.position.set(cx, 58, cz + 58);
  pediment.rotation.y = Math.PI / 4;
  pediment.castShadow = true;
  parent.add(pediment);
  for (const side of [-1, 1]) {
    addBox(parent, cx + side * 58, 18, cz, 40, 32, 52, granite);
    // Side colonnade hints
    for (let i = -3; i <= 3; i++) {
      addBox(parent, cx + side * 78, 16, cz + i * 6.5, 1.4, 28, 1.4, granite);
    }
  }
  // Dome stack: drum → hemisphere → lantern → Goddess of Liberty cone.
  const drum = new THREE.Mesh(new THREE.CylinderGeometry(24, 28, 32, 28), domeMat);
  drum.position.set(cx, 74, cz);
  drum.castShadow = true;
  parent.add(drum);
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    addBox(parent, cx + Math.cos(a) * 26, 74, cz + Math.sin(a) * 26, 1.2, 28, 1.2, granite);
  }
  const dome = new THREE.Mesh(new THREE.SphereGeometry(40, 36, 20, 0, Math.PI * 2, 0, Math.PI / 2), domeMat);
  dome.position.set(cx, 90, cz);
  dome.castShadow = true;
  parent.add(dome);
  for (let i = 0; i < 12; i++) {
    const rib = new THREE.Mesh(new THREE.BoxGeometry(0.85, 28, 0.85), ribMat);
    const a = (i / 12) * Math.PI * 2;
    rib.position.set(cx + Math.cos(a) * 16, 108, cz + Math.sin(a) * 16);
    rib.lookAt(cx, 108, cz);
    parent.add(rib);
  }
  const lantern = new THREE.Mesh(new THREE.CylinderGeometry(4.0, 5.0, 14, 12), domeMat);
  lantern.position.set(cx, 128, cz);
  parent.add(lantern);
  const statue = new THREE.Mesh(new THREE.ConeGeometry(1.7, 16, 6), statueMat);
  statue.position.set(cx, 144, cz);
  parent.add(statue);
}
