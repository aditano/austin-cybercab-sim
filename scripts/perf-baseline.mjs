/**
 * Headless perf sample for the Cybercab sim.
 * Measures (1) simulation and render submission cost via advanceTime and (2) a short live rAF window.
 * Usage: node scripts/perf-baseline.mjs [url] [label]
 */
import { chromium } from 'playwright';
import { writeFileSync, mkdirSync } from 'node:fs';

const url = process.argv[2] ?? 'http://127.0.0.1:4173/?preset=medium&force=1';
const label = process.argv[3] ?? 'baseline';
const outDir = 'output/perf';
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({
  headless: true,
  channel: process.env.NATIVE_GPU === '1' ? 'chromium' : undefined,
  args: process.env.NATIVE_GPU === '1' ? [] : ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
});
const deadline = setTimeout(() => {
  console.error('Benchmark timed out after 120 seconds');
  process.exitCode = 1;
  void browser.close();
}, 120_000);
deadline.unref();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.setDefaultTimeout(90_000);
await page.addInitScript(() => {
  sessionStorage.removeItem('cybercab-ride');
});

await page.goto(url, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => typeof window.advanceTime === 'function' && typeof window.render_game_to_text === 'function');
await page.waitForTimeout(500);

const metrics = await page.evaluate(async () => {
  const summarize = (list, unit = 'ms') => {
    if (!list.length) return { n: 0, avg: 0, p50: 0, p95: 0 };
    const sorted = [...list].sort((a, b) => a - b);
    const avg = list.reduce((s, v) => s + v, 0) / list.length;
    const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
    return {
      n: list.length,
      [`avg${unit}`]: +avg.toFixed(2),
      [`p50${unit}`]: +pct(0.5).toFixed(2),
      [`p95${unit}`]: +pct(0.95).toFixed(2),
    };
  };

  // Includes UI rebuild and render submission by advanceTime.
  const stepCosts = [];
  for (let i = 0; i < 5; i++) {
    const t0 = performance.now();
    window.advanceTime(50);
    stepCosts.push(performance.now() - t0);
  }

  // Live frames for up to 4s or 45 samples, whichever first.
  const frameDts = await new Promise((resolve) => {
    const samples = [];
    let last = performance.now();
    let start = last;
    let warmed = 0;
    const tick = (now) => {
      const dt = now - last;
      last = now;
      warmed += 1;
      // Exclude shader compilation and the first two frames from the sample window.
      if (warmed === 2) start = now;
      if (warmed > 2) samples.push(dt);
      if (samples.length >= 45 || (now - start > 4000)) resolve(samples);
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

  const state = JSON.parse(window.render_game_to_text());
  const gl = state.renderBackend === 'webgl' ? document.querySelector('#scene').getContext('webgl2') : null;
  const debug = gl?.getExtension('WEBGL_debug_renderer_info');
  const adapter = state.renderBackend === 'webgpu' ? await navigator.gpu?.requestAdapter() : null;
  return {
    stepAndRender50ms: summarize(stepCosts, 'Ms'),
    liveFrame: {
      ...summarize(frameDts, 'Ms'),
      fpsAvg: frameDts.length >= 10
        ? +(1000 / (frameDts.reduce((s, v) => s + v, 0) / frameDts.length)).toFixed(1)
        : null,
    },
    backend: state.renderBackend,
    renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : adapter?.info?.description || adapter?.info?.architecture || 'unknown',
    quality: state.quality,
    phase: state.phase,
    distance: state.distance,
  };
});

const path = `${outDir}/perf-${label}.json`;
writeFileSync(path, JSON.stringify({ url, label, metrics, at: new Date().toISOString() }, null, 2));
console.log(JSON.stringify({ url, label, metrics }, null, 2));
clearTimeout(deadline);
await browser.close();
