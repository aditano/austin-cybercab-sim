#!/usr/bin/env node
/**
 * Bake lightweight PBR maps into public/models/cybercab.glb.
 *
 * Regenerates usable UVs (export left broken TEXCOORD_0 on body parts and no
 * UVs on tires/cabin screens), attaches procedural maps from
 * tools/cybercab/maps/, tunes clearcoat/glass factors, then meshopt-compresses.
 * Original photo-fit model only — no manufacturer CAD.
 *
 * Usage:
 *   python3 tools/cybercab/gen_pbr_maps.py
 *   node tools/cybercab/bake_pbr.mjs [--in PATH] [--out PATH]
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, KHRMaterialsClearcoat } from '@gltf-transform/extensions';
import { meshopt, textureCompress, unpartition } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const MAPS = path.join(__dirname, 'maps');

const args = process.argv.slice(2);
function arg(name, fallback) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
}

const IN = path.resolve(arg('--in', path.join(ROOT, 'public/models/cybercab.glb')));
const OUT = path.resolve(arg('--out', IN));
const BEFORE_SNAP = '/tmp/cybercab.before.glb';

const PAINT_MATS = new Set(['paint-champagne', 'aero-cover', 'aero-cover-inner']);
const CABIN_AO_MATS = new Set(['cabin-shell', 'door-jamb', 'carpet', 'seat-leather', 'seat-insert', 'dash-soft']);
const TIRE_MATS = new Set(['tire-rubber', 'tire-sidewall']);
const GLASS_MATS = new Set(['glass-tinted', 'glass-windshield']);

function cylUV(pos, mode) {
  const n = pos.getCount();
  const out = new Float32Array(n * 2);
  let ymin = Infinity;
  let ymax = -Infinity;
  let xmin = Infinity;
  let xmax = -Infinity;
  const p = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    pos.getElement(i, p);
    ymin = Math.min(ymin, p[1]);
    ymax = Math.max(ymax, p[1]);
    xmin = Math.min(xmin, p[0]);
    xmax = Math.max(xmax, p[0]);
  }
  const yspan = Math.max(1e-5, ymax - ymin);
  const xspan = Math.max(1e-5, xmax - xmin);
  for (let i = 0; i < n; i++) {
    pos.getElement(i, p);
    if (mode === 'tire') {
      const u = (Math.atan2(p[2], p[1]) + Math.PI) / (Math.PI * 2);
      const v = (p[0] - xmin) / xspan;
      out[i * 2] = u;
      out[i * 2 + 1] = v;
    } else {
      const u = (Math.atan2(p[0], p[2]) + Math.PI) / (Math.PI * 2);
      const v = (p[1] - ymin) / yspan;
      out[i * 2] = u;
      out[i * 2 + 1] = v;
    }
  }
  return out;
}

function planarUV(pos) {
  const n = pos.getCount();
  const out = new Float32Array(n * 2);
  let xmin = Infinity;
  let xmax = -Infinity;
  let ymin = Infinity;
  let ymax = -Infinity;
  const p = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    pos.getElement(i, p);
    xmin = Math.min(xmin, p[0]);
    xmax = Math.max(xmax, p[0]);
    ymin = Math.min(ymin, p[1]);
    ymax = Math.max(ymax, p[1]);
  }
  const xspan = Math.max(1e-5, xmax - xmin);
  const yspan = Math.max(1e-5, ymax - ymin);
  for (let i = 0; i < n; i++) {
    pos.getElement(i, p);
    out[i * 2] = (p[0] - xmin) / xspan;
    out[i * 2 + 1] = (p[1] - ymin) / yspan;
  }
  return out;
}

function ensureUV(doc, prim, mode) {
  const pos = prim.getAttribute('POSITION');
  if (!pos) return;
  const uvData = mode === 'planar' ? planarUV(pos) : cylUV(pos, mode);
  const buffer = doc.getRoot().listBuffers()[0] ?? doc.createBuffer();
  const old = prim.getAttribute('TEXCOORD_0');
  const old2 = prim.getAttribute('TEXCOORD_1');
  const acc = doc.createAccessor().setType('VEC2').setArray(uvData).setBuffer(buffer);
  prim.setAttribute('TEXCOORD_0', acc);
  // AO uses TEXCOORD_0 at runtime (vehicle.ts sets aoMap.channel = 0).
  if (old2) prim.setAttribute('TEXCOORD_1', null);
  if (old && old.listParents().length === 0) old.dispose();
  if (old2 && old2.listParents().length === 0) old2.dispose();
}

function loadTexture(doc, file, name) {
  return doc.createTexture(name)
    .setMimeType('image/png')
    .setImage(fs.readFileSync(file))
    .setURI(path.basename(file));
}

function setClearcoat(clearcoatExt, mat, factor, roughness) {
  let clearcoat = mat.getExtension('KHR_materials_clearcoat');
  if (!clearcoat) {
    clearcoat = clearcoatExt.createClearcoat();
    mat.setExtension('KHR_materials_clearcoat', clearcoat);
  }
  clearcoat.setClearcoatFactor(factor);
  clearcoat.setClearcoatRoughnessFactor(roughness);
}

function packTireOrm() {
  const roughPath = path.join(MAPS, 'tire-rough.png');
  const tmp = path.join(MAPS, '_tire-orm.png');
  const py = `
from PIL import Image
im = Image.open(${JSON.stringify(roughPath)}).convert('L')
orm = Image.new('RGB', im.size)
px, src = orm.load(), im.load()
w, h = im.size
for y in range(h):
  for x in range(w):
    g = src[x, y]
    px[x, y] = (255, g, 0)
orm.save(${JSON.stringify(tmp)})
`;
  const res = spawnSync('python3', ['-c', py], { encoding: 'utf8' });
  if (res.status !== 0) throw new Error(res.stderr || 'tire ORM pack failed');
  const bytes = fs.readFileSync(tmp);
  fs.unlinkSync(tmp);
  return bytes;
}

async function main() {
  for (const file of [
    'paint-orm.png', 'paint-albedo.png', 'tire-albedo.png', 'tire-rough.png',
    'cabin-ao.png', 'screen-emissive.png',
  ]) {
    if (!fs.existsSync(path.join(MAPS, file))) {
      throw new Error(`Missing ${file}. Run: python3 tools/cybercab/gen_pbr_maps.py`);
    }
  }

  await MeshoptDecoder.ready;
  await MeshoptEncoder.ready;

  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({
      'meshopt.decoder': MeshoptDecoder,
      'meshopt.encoder': MeshoptEncoder,
    });

  const doc = await io.read(IN);
  const clearcoatExt = doc.createExtension(KHRMaterialsClearcoat);
  clearcoatExt.setRequired(false);

  const paintAlbedo = loadTexture(doc, path.join(MAPS, 'paint-albedo.png'), 'paint-albedo');
  const paintOrm = loadTexture(doc, path.join(MAPS, 'paint-orm.png'), 'paint-orm');
  const tireAlbedo = loadTexture(doc, path.join(MAPS, 'tire-albedo.png'), 'tire-albedo');
  const tireOrm = doc.createTexture('tire-orm').setMimeType('image/png').setImage(packTireOrm());
  const cabinAo = loadTexture(doc, path.join(MAPS, 'cabin-ao.png'), 'cabin-ao');
  const screenEmit = loadTexture(doc, path.join(MAPS, 'screen-emissive.png'), 'screen-emissive');

  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const mat = prim.getMaterial();
      if (!mat) continue;
      const name = mat.getName();
      if (PAINT_MATS.has(name) || CABIN_AO_MATS.has(name) || name === 'trim-satin-black' || name === 'trim-gloss-black') {
        ensureUV(doc, prim, 'body');
      } else if (TIRE_MATS.has(name) || name === 'hub-cap' || name === 'wheel-liner') {
        ensureUV(doc, prim, 'tire');
      } else if (name === 'screen' || name === 'screen-ui') {
        ensureUV(doc, prim, 'planar');
      } else if (GLASS_MATS.has(name) || name === 'glass-frit') {
        ensureUV(doc, prim, 'body');
      }
    }
  }

  for (const mat of doc.getRoot().listMaterials()) {
    const name = mat.getName();
    if (PAINT_MATS.has(name)) {
      mat.setBaseColorTexture(paintAlbedo);
      mat.setMetallicRoughnessTexture(paintOrm);
      mat.setOcclusionTexture(paintOrm);
      mat.getOcclusionTextureInfo()?.setTexCoord(0);
      if (name === 'paint-champagne') {
        mat.setBaseColorFactor([0.82, 0.70, 0.48, 1]);
        mat.setMetallicFactor(1);
        mat.setRoughnessFactor(1);
        setClearcoat(clearcoatExt, mat, 0.96, 0.038);
      } else if (name === 'aero-cover') {
        // Match champagne body so aero discs don't read as yellow plastic.
        mat.setBaseColorFactor([0.80, 0.68, 0.46, 1]);
        mat.setMetallicFactor(1);
        mat.setRoughnessFactor(1);
        setClearcoat(clearcoatExt, mat, 0.9, 0.045);
      } else if (name === 'aero-cover-inner') {
        mat.setBaseColorFactor([0.76, 0.64, 0.44, 1]);
        mat.setMetallicFactor(1);
        mat.setRoughnessFactor(1);
        setClearcoat(clearcoatExt, mat, 0.92, 0.04);
      }
    } else if (TIRE_MATS.has(name)) {
      mat.setBaseColorTexture(tireAlbedo);
      mat.setBaseColorFactor([1, 1, 1, 1]);
      mat.setMetallicRoughnessTexture(tireOrm);
      mat.setMetallicFactor(1);
      mat.setRoughnessFactor(1);
    } else if (CABIN_AO_MATS.has(name)) {
      mat.setOcclusionTexture(cabinAo);
      mat.getOcclusionTextureInfo()?.setTexCoord(0);
      // Slightly darker soft trim so cabin reads nested, not flat grey.
      if (name === 'cabin-shell') mat.setBaseColorFactor([0.09, 0.095, 0.105, 1]);
      if (name === 'seat-leather') mat.setBaseColorFactor([0.12, 0.11, 0.105, 1]);
      if (name === 'dash-soft') mat.setBaseColorFactor([0.08, 0.085, 0.09, 1]);
      if (name === 'carpet') mat.setBaseColorFactor([0.06, 0.06, 0.065, 1]);
    } else if (name === 'screen') {
      mat.setEmissiveTexture(screenEmit);
      mat.setEmissiveFactor([1, 1, 1]);
      setClearcoat(clearcoatExt, mat, 1.0, 0.015);
    } else if (GLASS_MATS.has(name)) {
      // Thin alpha glass only — no KHR transmission (avoids mobile bloom/blowups).
      mat.setRoughnessFactor(Math.min(mat.getRoughnessFactor(), 0.028));
      setClearcoat(clearcoatExt, mat, 0.55, 0.03);
      if (name === 'glass-windshield') mat.setBaseColorFactor([0.045, 0.055, 0.065, 0.28]);
      if (name === 'glass-tinted') mat.setBaseColorFactor([0.028, 0.032, 0.038, 0.38]);
    } else if (name === 'glass-frit') {
      setClearcoat(clearcoatExt, mat, 0.78, 0.02);
    } else if (name === 'trim-satin-black' || name === 'trim-gloss-black') {
      setClearcoat(clearcoatExt, mat, name === 'trim-gloss-black' ? 0.9 : 0.35, name === 'trim-gloss-black' ? 0.04 : 0.18);
      if (name === 'trim-gloss-black') {
        mat.setMetallicFactor(Math.max(mat.getMetallicFactor(), 0.55));
        mat.setRoughnessFactor(Math.min(mat.getRoughnessFactor(), 0.28));
      }
    }
  }

  await doc.transform(
    textureCompress({
      targetFormat: 'webp',
      resize: [512, 512],
      quality: 90,
      slots: /(baseColor|metallicRoughness|occlusion|emissive)/,
    }),
    unpartition(),
    meshopt({
      encoder: MeshoptEncoder,
      level: 'high',
      quantizePosition: 16,
      quantizeNormal: 12,
      quantizeTexcoord: 12,
    }),
  );

  await io.write(OUT, doc);
  const before = fs.existsSync(BEFORE_SNAP) ? fs.statSync(BEFORE_SNAP).size : fs.statSync(IN).size;
  const after = fs.statSync(OUT).size;
  console.log(JSON.stringify({
    out: OUT,
    bytesBefore: before,
    bytesAfter: after,
    kibBefore: Math.round(before / 1024),
    kibAfter: Math.round(after / 1024),
  }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
