import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Blob } from 'node:buffer';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { orientPedestrianUpright } from '../src/assets.ts';

globalThis.self = globalThis;
globalThis.Blob = Blob;
globalThis.URL.createObjectURL ??= () => 'blob:test';
globalThis.URL.revokeObjectURL ??= () => {};
globalThis.Image = class Image {
  set src(_v) { queueMicrotask(() => this.onload?.()); }
  get src() { return ''; }
};
globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });

async function loadGlb(rel) {
  const buf = readFileSync(new URL(`../${rel}`, import.meta.url));
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  return new Promise((resolve, reject) => {
    loader.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '', resolve, reject);
  });
}

function spineY(root) {
  root.updateMatrixWorld(true);
  let hips = null;
  let head = null;
  root.traverse((obj) => {
    if (!hips && obj.name.endsWith('Hips')) hips = obj;
    if (!head && obj.name.endsWith('Head')) head = obj;
  });
  assert.ok(hips && head, 'rig has Hips and Head');
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  hips.getWorldPosition(a);
  head.getWorldPosition(b);
  return b.sub(a).normalize().y;
}

function retargetQuatOnly(clip, bones, strip) {
  const tracks = [];
  for (const track of clip.tracks) {
    const dot = track.name.lastIndexOf('.');
    if (dot < 0) continue;
    let node = track.name.slice(0, dot);
    const prop = track.name.slice(dot + 1);
    if (prop !== 'quaternion') continue;
    if (strip && node.startsWith(strip)) node = node.slice(strip.length);
    if (!bones.has(node)) continue;
    const copy = track.clone();
    copy.name = `${node}.${prop}`;
    tracks.push(copy);
  }
  return new THREE.AnimationClip(clip.name, clip.duration, tracks);
}

test('Soldier Walk retarget tips civilians; orientPedestrianUpright stands them up', async () => {
  const soldier = await loadGlb('public/models/people/soldier.glb');
  const walkSrc = soldier.animations.find((clip) => clip.name === 'Walk');
  assert.ok(walkSrc, 'soldier Walk clip');

  for (const [file, strip] of [
    ['public/models/people/aj.glb', ''],
    ['public/models/people/civilian.glb', 'mixamorig'],
    ['public/models/people/michelle.glb', ''],
  ]) {
    const gltf = await loadGlb(file);
    const model = SkeletonUtils.clone(gltf.scene);
    const bones = new Set();
    model.traverse((obj) => { if (obj.isBone) bones.add(obj.name); });
    const walk = retargetQuatOnly(walkSrc, bones, strip);
    const mixer = new THREE.AnimationMixer(model);
    mixer.clipAction(walk).play();
    mixer.update(0.4);
    model.updateMatrixWorld(true);
    // Most tip onto ±Z; Michelle goes nearly upside-down (−Y). Either way, not sidewalk-upright.
    assert.ok(spineY(model) < 0.85, `${file} should not be upright after Walk retarget (y=${spineY(model)})`);
    orientPedestrianUpright(model);
    assert.ok(spineY(model) > 0.85, `${file} should stand upright after correction`);
  }
});

test('authored cabin screen faces the nose; replacement plane faces the cabin', async () => {
  const gltf = await loadGlb('public/models/cybercab.glb');
  gltf.scene.updateMatrixWorld(true);
  let authored = null;
  gltf.scene.traverse((obj) => {
    if (authored || !(obj instanceof THREE.Mesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    if (mats.some((m) => m && /^screen$/i.test(m.name))) authored = obj;
  });
  assert.ok(authored, 'screen material mesh exists in cybercab.glb');
  const avg = new THREE.Vector3();
  const nor = authored.geometry.attributes.normal;
  const normalMatrix = new THREE.Matrix3().getNormalMatrix(authored.matrixWorld);
  for (let i = 0; i < nor.count; i++) {
    avg.add(new THREE.Vector3().fromBufferAttribute(nor, i).applyMatrix3(normalMatrix).normalize());
  }
  avg.normalize();
  // Authored slab reads as a floating panel (up/nose-biased), not a cabin-facing display.
  assert.ok(avg.z < 0.5, `authored screen should not face cabin (+Z), got ${avg.toArray()}`);

  // Mirror mountCabinCenterScreen: hide slab, add cabin-facing plane at same center.
  const center = new THREE.Box3().setFromObject(authored).getCenter(new THREE.Vector3());
  authored.visible = false;
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(0.52, 0.3), authored.material.clone());
  panel.position.copy(center);
  panel.rotation.x = THREE.MathUtils.degToRad(-18);
  gltf.scene.add(panel);
  panel.updateMatrixWorld(true);
  const face = new THREE.Vector3(0, 0, 1)
    .applyMatrix3(new THREE.Matrix3().getNormalMatrix(panel.matrixWorld))
    .normalize();
  assert.ok(face.z > 0.7, `replacement screen faces cabin (+Z), got ${face.toArray()}`);
  assert.equal(authored.visible, false);
});
