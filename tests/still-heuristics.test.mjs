import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeStill, evaluateStillGates, STILL_GATES } from './still-heuristics.mjs';

function fillRect(data, width, x0, y0, x1, y1, rgb) {
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * width + x) * 4;
      data[i] = rgb[0];
      data[i + 1] = rgb[1];
      data[i + 2] = rgb[2];
      data[i + 3] = 255;
    }
  }
}

test('clean street still clears sidewalk-scale gates', () => {
  const width = 200;
  const height = 120;
  const data = new Uint8Array(width * height * 4);
  // Beige buildings + grey road + pale sky (WebGL bottom-up).
  fillRect(data, width, 0, 0, width, 40, [90, 88, 84]);
  fillRect(data, width, 0, 40, width, 80, [180, 170, 155]);
  fillRect(data, width, 0, 80, width, height, [210, 214, 218]);
  const metrics = analyzeStill(data, width, height, 'walk');
  const gate = evaluateStillGates(metrics);
  assert.equal(gate.ok, true, gate.failures.join('; '));
  assert.ok(metrics.meanLuma > STILL_GATES.minMeanLuma);
});

test('lavender column run fails the lamp gate', () => {
  const width = 200;
  const height = 200;
  const data = new Uint8Array(width * height * 4);
  fillRect(data, width, 0, 0, width, height, [180, 170, 155]);
  // Tall saturated purple shaft on the right (historical Kenney lamp bake).
  fillRect(data, width, 160, 20, 168, 180, [190, 90, 210]);
  const metrics = analyzeStill(data, width, height, 'walk');
  assert.ok(metrics.lavenderRunPx > STILL_GATES.maxLavenderRunPx, `run=${metrics.lavenderRunPx}`);
  const gate = evaluateStillGates(metrics);
  assert.equal(gate.ok, false);
  assert.match(gate.failures.join(' '), /lavender/);
});

test('black road boxes fail the dark-road gate', () => {
  const width = 200;
  const height = 120;
  const data = new Uint8Array(width * height * 4);
  fillRect(data, width, 0, 0, width, height, [160, 160, 160]);
  // Near-black rectangles in the walk road band (and chase side bands).
  fillRect(data, width, 20, 12, 60, 40, [4, 4, 4]);
  fillRect(data, width, 140, 12, 180, 40, [4, 4, 4]);
  fillRect(data, width, 60, 15, 140, 40, [4, 4, 4]);
  const walk = analyzeStill(data, width, height, 'walk');
  assert.ok(walk.darkRoadShare > STILL_GATES.maxDarkRoadShare, `walk share=${walk.darkRoadShare}`);
  assert.equal(evaluateStillGates(walk).ok, false);
  const chase = analyzeStill(data, width, height, 'chase');
  assert.ok(chase.darkRoadShare > STILL_GATES.maxDarkRoadShare, `chase share=${chase.darkRoadShare}`);
  assert.match(evaluateStillGates(chase).failures.join(' '), /dark road/);
});
