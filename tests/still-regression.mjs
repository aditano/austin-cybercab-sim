/**
 * Still regression harness — forced Medium/High walk + chase captures.
 *
 * Captures 1440×900 canvas stills comparable to the Congress Avenue critique
 * framing, then runs sidewalk-scale pixel gates (sign / lamp / column / road).
 *
 * Prerequisites:
 *   npx playwright install chromium
 *   npm run build && npm run preview   # or: npm run dev
 *
 * Run:
 *   SIM_URL=http://127.0.0.1:4173 node tests/still-regression.mjs
 *
 * Env:
 *   SIM_URL       Preview or dev server (default http://127.0.0.1:4173)
 *   STILLS_DIR    Output directory (default output/stills)
 *   STILLS_PRESETS  Comma list (default medium,high)
 *
 * Exit 0 when every preset/view clears the gates; non-zero on failure.
 * See docs/STILLS.md for what gates visual PRs.
 */
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { analyzeStill, evaluateStillGates, STILL_GATES } from './still-heuristics.mjs';

const base = process.env.SIM_URL || 'http://127.0.0.1:4173';
const outDir = process.env.STILLS_DIR || path.resolve('output/stills');
const presets = (process.env.STILLS_PRESETS || 'medium,high')
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);

fs.mkdirSync(outDir, { recursive: true });

const VIEWPORT = { width: 1440, height: 900 };

/** Force WebGL for SwiftShader CI unless the caller already set `webgpu`. */
function harnessUrl(pathnameQuery) {
  const url = new URL(pathnameQuery, base.endsWith('/') ? base : `${base}/`);
  if (!url.searchParams.has('webgpu')) url.searchParams.set('webgpu', '0');
  return url.toString();
}

const browser = await chromium.launch({
  headless: true,
  args: [
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
  ],
});

/**
 * @param {import('playwright').Page} page
 */
async function waitReady(page) {
  await page.waitForFunction(
    () => typeof window.advanceTime === 'function'
      && typeof window.render_game_to_text === 'function'
      && !document.getElementById('boot'),
    null,
    { timeout: 180000 },
  );
}

/**
 * @param {import('playwright').Page} page
 * @param {string} file
 */
async function saveCanvasPng(page, file) {
  const uri = await page.evaluate(() => {
    window.advanceTime(0);
    return document.querySelector('#scene').toDataURL('image/png');
  });
  const body = uri.slice(uri.indexOf(',') + 1);
  fs.writeFileSync(file, Buffer.from(body, 'base64'));
}

/**
 * @param {import('playwright').Page} page
 */
async function readCanvasRgba(page) {
  const shot = await page.evaluate(() => {
    const canvas = document.querySelector('#scene');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) throw new Error('no webgl context');
    window.advanceTime(0);
    const w = canvas.width;
    const h = canvas.height;
    const pixels = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < pixels.length; i += chunk) {
      bin += String.fromCharCode(...pixels.subarray(i, i + chunk));
    }
    return { width: w, height: h, b64: btoa(bin) };
  });
  return {
    width: shot.width,
    height: shot.height,
    pixels: new Uint8Array(Buffer.from(shot.b64, 'base64')),
  };
}

/**
 * @param {import('playwright').Page} page
 */
async function hidePhone(page) {
  const visible = await page.evaluate(() => JSON.parse(window.render_game_to_text()).phoneVisible);
  if (!visible) return;
  await page.keyboard.press('p');
  await page.evaluate(() => window.advanceTime(32));
}

/**
 * @param {import('playwright').Page} page
 * @param {'walk'|'chase'} view
 */
async function setCamera(page, view) {
  await hidePhone(page);
  for (let attempt = 0; attempt < 3; attempt++) {
    const state = await page.evaluate(() => JSON.parse(window.render_game_to_text()));
    if (state.camera === view) {
      await page.evaluate(() => window.advanceTime(200));
      return page.evaluate(() => JSON.parse(window.render_game_to_text()));
    }
    // C cycles walk ↔ chase in explore (cabin only after board).
    await page.keyboard.press('c');
    await page.evaluate(() => window.advanceTime(200));
  }
  const after = await page.evaluate(() => JSON.parse(window.render_game_to_text()));
  assert.equal(after.camera, view, `expected ${view} camera, got ${after.camera}`);
  return after;
}

/**
 * @param {string} preset
 */
async function capturePreset(preset) {
  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  await page.addInitScript(() => {
    window.__cybercabPause = true;
    try { sessionStorage.removeItem('cybercab-ride'); } catch { /* private */ }
  });
  page.setDefaultTimeout(180000);

  const url = harnessUrl(`?preset=${preset}&force=1`);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await waitReady(page);
  await page.evaluate(() => window.advanceTime(500));

  const boot = await page.evaluate(() => JSON.parse(window.render_game_to_text()));
  assert.equal(boot.quality, preset, `${preset} was clamped to ${boot.quality}`);
  assert.equal(boot.forcedPreset, preset);

  /** @type {Array<Record<string, unknown>>} */
  const views = [];
  for (const view of /** @type {const} */ (['walk', 'chase'])) {
    const state = await setCamera(page, view);
    if (view === 'chase') {
      assert.ok(
        state.cameraGap > 5.5 && state.cameraGap < 18,
        `chase cameraGap out of range (${state.cameraGap})`,
      );
    }

    const file = path.join(outDir, `${preset}-${view}.png`);
    await saveCanvasPng(page, file);

    const { width, height, pixels } = await readCanvasRgba(page);
    const metrics = analyzeStill(pixels, width, height, view);
    const gate = evaluateStillGates(metrics);
    views.push({
      view,
      file,
      cameraGap: state.cameraGap,
      position: state.position,
      metrics,
      gate,
    });
  }

  const webgl = errors.filter((line) => /webgl|context|shader|ssr|csm/i.test(line));
  await context.close();
  return {
    preset,
    quality: boot.quality,
    reflections: boot.reflections,
    cascades: boot.cascades,
    views,
    webgl,
    errors,
  };
}

const started = Date.now();
const results = [];
let failed = false;

for (const preset of presets) {
  console.error(`capturing ${preset} walk+chase @ ${VIEWPORT.width}x${VIEWPORT.height}…`);
  const result = await capturePreset(preset);
  results.push(result);
  for (const view of result.views) {
    const status = view.gate.ok ? 'PASS' : 'FAIL';
    console.error(`  ${status} ${preset}-${view.view}.png  luma=${view.metrics.meanLuma} lavender=${view.metrics.lavenderRunPx} orange=${view.metrics.orangeCount} blue=${view.metrics.blueColumnPixels} darkRoad=${view.metrics.darkRoadShare}`);
    if (!view.gate.ok) {
      failed = true;
      for (const line of view.gate.failures) console.error(`    - ${line}`);
    }
  }
  if (result.webgl.length) {
    failed = true;
    console.error(`  FAIL webgl/console: ${result.webgl.join(' | ')}`);
  }
}

await browser.close();

const report = {
  at: new Date().toISOString(),
  base,
  viewport: VIEWPORT,
  elapsedMs: Date.now() - started,
  gates: STILL_GATES,
  results,
  ok: !failed,
};

const reportPath = path.join(outDir, 'report.json');
fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));

const manifest = results.flatMap((r) => r.views.map((v) => ({
  preset: r.preset,
  view: v.view,
  file: path.relative(process.cwd(), v.file),
  ok: v.gate.ok,
  failures: v.gate.failures,
  metrics: v.metrics,
})));
fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));

console.log(JSON.stringify({
  ok: report.ok,
  report: path.relative(process.cwd(), reportPath),
  stills: manifest.map((m) => m.file),
  elapsedMs: report.elapsedMs,
}, null, 2));

if (failed) {
  console.error('still regression FAILED — see docs/STILLS.md');
  process.exit(1);
}
console.error('still regression PASS');
