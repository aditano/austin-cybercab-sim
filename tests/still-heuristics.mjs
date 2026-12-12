/**
 * Pixel heuristics for Congress walk/chase stills.
 * Catches historical sidewalk-scale regressions (lavender lamp column, giant
 * orange sign, blue facade module, unlit black road boxes).
 *
 * `data` is bottom-up WebGL RGBA (readPixels). Row 0 is the bottom of the frame.
 */

/** @typedef {{ r: number, g: number, b: number, luma: number, sat: number, hue: number }} PixelStats */

/**
 * @param {Uint8Array|Buffer} data
 * @param {number} width
 * @param {number} height
 * @param {number} x
 * @param {number} y from bottom (WebGL)
 */
export function samplePixel(data, width, height, x, y) {
  const xi = Math.max(0, Math.min(width - 1, x | 0));
  const yi = Math.max(0, Math.min(height - 1, y | 0));
  const i = (yi * width + xi) * 4;
  const r = data[i];
  const g = data[i + 1];
  const b = data[i + 2];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const sat = max === 0 ? 0 : (max - min) / max;
  let hue = 0;
  if (max !== min) {
    const d = max - min;
    if (max === r) hue = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) hue = ((b - r) / d + 2) / 6;
    else hue = ((r - g) / d + 4) / 6;
  }
  return { r, g, b, luma, sat, hue };
}

function isLavender(p) {
  // Saturated purple/magenta: high R+B, depressed G (Kenney lamp atlas smear).
  return p.sat > 0.28 && p.r > 90 && p.b > 90 && p.g < p.r * 0.78 && p.g < p.b * 0.78 && p.luma > 40 && p.luma < 210;
}

function isCompactOrange(p) {
  // Stop-sign / warning orange (sky orange is paler and less saturated).
  return p.r > 170 && p.g > 70 && p.g < 170 && p.b < 90 && p.sat > 0.35 && (p.r - p.g) > 40;
}

function isSaturatedBlue(p) {
  // Poly Haven facade module “blue column” on the sidewalk.
  return p.sat > 0.28 && p.b > 110 && p.b > p.r * 1.15 && p.b > p.g * 1.1 && p.luma > 50 && p.luma < 200;
}

/**
 * Longest contiguous vertical run of predicate-matching pixels.
 * @param {(p: PixelStats) => boolean} pred
 */
export function longestVerticalRun(data, width, height, pred, x0, x1, y0, y1) {
  let best = 0;
  let bestX = x0;
  for (let x = x0; x < x1; x++) {
    let run = 0;
    for (let y = y0; y < y1; y++) {
      if (pred(samplePixel(data, width, height, x, y))) {
        run += 1;
        if (run > best) {
          best = run;
          bestX = x;
        }
      } else {
        run = 0;
      }
    }
  }
  return { length: best, x: bestX };
}

/**
 * Mean RGB/luma over a rectangle. yFromBottom is WebGL space.
 */
export function regionMean(data, width, height, x0, y0, x1, y1) {
  let r = 0;
  let g = 0;
  let b = 0;
  let luma = 0;
  let n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const p = samplePixel(data, width, height, x, y);
      r += p.r;
      g += p.g;
      b += p.b;
      luma += p.luma;
      n += 1;
    }
  }
  if (!n) return { r: 0, g: 0, b: 0, luma: 0, n: 0 };
  return { r: r / n, g: g / n, b: b / n, luma: luma / n, n };
}

/**
 * @param {Uint8Array|Buffer} data
 * @param {number} width
 * @param {number} height
 * @param {'walk'|'chase'} view
 */
export function analyzeStill(data, width, height, view) {
  const mean = regionMean(data, width, height, 0, 0, width, height);

  // Upper half of frame in WebGL coords is y >= height/2.
  const lavender = longestVerticalRun(
    data, width, height, isLavender,
    Math.floor(width * 0.45), width,
    Math.floor(height * 0.05), Math.floor(height * 0.95),
  );

  // Upper-right: compact orange sign blobs (historical giant stop sign).
  const orangeBand = {
    x0: Math.floor(width * 0.55),
    x1: width,
    y0: Math.floor(height * 0.55),
    y1: height,
  };
  let orangeCount = 0;
  let orangeMinX = width;
  let orangeMaxX = 0;
  let orangeMinY = height;
  let orangeMaxY = 0;
  for (let y = orangeBand.y0; y < orangeBand.y1; y++) {
    for (let x = orangeBand.x0; x < orangeBand.x1; x++) {
      if (!isCompactOrange(samplePixel(data, width, height, x, y))) continue;
      orangeCount += 1;
      if (x < orangeMinX) orangeMinX = x;
      if (x > orangeMaxX) orangeMaxX = x;
      if (y < orangeMinY) orangeMinY = y;
      if (y > orangeMaxY) orangeMaxY = y;
    }
  }
  const orangeArea = orangeCount
    ? (orangeMaxX - orangeMinX + 1) * (orangeMaxY - orangeMinY + 1)
    : 0;
  const orangeDensity = orangeArea > 0 ? orangeCount / orangeArea : 0;

  // Right sidewalk strip (where facade module / lamp column bugs appeared).
  const rightStrip = regionMean(
    data, width, height,
    Math.floor(width * 0.78), Math.floor(height * 0.15),
    Math.floor(width * 0.96), Math.floor(height * 0.55),
  );
  let blueColumnPixels = 0;
  for (let y = Math.floor(height * 0.15); y < Math.floor(height * 0.55); y++) {
    for (let x = Math.floor(width * 0.78); x < Math.floor(width * 0.96); x++) {
      if (isSaturatedBlue(samplePixel(data, width, height, x, y))) blueColumnPixels += 1;
    }
  }

  // Road crops for unlit black wear boxes (CRITIQUE round 4/5).
  // Chase keeps the cab in the lower center, so sample left/right asphalt only.
  // Walk uses a lower-center band. Near-black = luma < 18 (boxes were ~0–10).
  /** @type {Array<{ x0: number, x1: number, y0: number, y1: number }>} */
  const roadBands = view === 'chase'
    ? [
      {
        x0: Math.floor(width * 0.08),
        x1: Math.floor(width * 0.32),
        y0: Math.floor(height * 0.06),
        y1: Math.floor(height * 0.36),
      },
      {
        x0: Math.floor(width * 0.68),
        x1: Math.floor(width * 0.92),
        y0: Math.floor(height * 0.06),
        y1: Math.floor(height * 0.36),
      },
    ]
    : [
      {
        x0: Math.floor(width * 0.28),
        x1: Math.floor(width * 0.72),
        y0: Math.floor(height * 0.08),
        y1: Math.floor(height * 0.38),
      },
    ];
  let darkRoad = 0;
  let roadN = 0;
  for (const road of roadBands) {
    for (let y = road.y0; y < road.y1; y++) {
      for (let x = road.x0; x < road.x1; x++) {
        const p = samplePixel(data, width, height, x, y);
        roadN += 1;
        if (p.luma < 18) darkRoad += 1;
      }
    }
  }

  return {
    view,
    width,
    height,
    meanLuma: Number(mean.luma.toFixed(2)),
    meanRgb: [Math.round(mean.r), Math.round(mean.g), Math.round(mean.b)],
    lavenderRunPx: lavender.length,
    lavenderRunX: lavender.x,
    orangeCount,
    orangeDensity: Number(orangeDensity.toFixed(3)),
    orangeBBoxArea: orangeArea,
    rightStripRgb: [Math.round(rightStrip.r), Math.round(rightStrip.g), Math.round(rightStrip.b)],
    blueColumnPixels,
    darkRoadPixels: darkRoad,
    darkRoadShare: roadN ? Number((darkRoad / roadN).toFixed(4)) : 0,
  };
}

/**
 * Gates that visual PRs must clear for Medium/High walk+chase stills.
 * Thresholds track the fixed CRITIQUE regressions (rounds 3–5).
 */
export const STILL_GATES = {
  /** Frame must not be an empty/black canvas. */
  minMeanLuma: 45,
  /** Lavender lamp column was ~241 px; fixed stills stayed under ~80. */
  maxLavenderRunPx: 100,
  /** Compact orange stop-sign blobs: dense cluster in a small bbox. */
  maxOrangeCount: 2200,
  maxOrangeDensity: 0.42,
  /** Blue facade module on sidewalk. */
  maxBlueColumnPixels: 1800,
  /** Unlit black road boxes (luma &lt; 18 in asphalt crops). */
  maxDarkRoadShare: 0.035,
};

/**
 * @param {ReturnType<typeof analyzeStill>} metrics
 * @param {typeof STILL_GATES} [gates]
 * @returns {{ ok: boolean, failures: string[] }}
 */
export function evaluateStillGates(metrics, gates = STILL_GATES) {
  const failures = [];
  if (metrics.meanLuma < gates.minMeanLuma) {
    failures.push(`mean luma ${metrics.meanLuma} < ${gates.minMeanLuma} (black/empty frame)`);
  }
  if (metrics.lavenderRunPx > gates.maxLavenderRunPx) {
    failures.push(`lavender vertical run ${metrics.lavenderRunPx}px at x=${metrics.lavenderRunX} > ${gates.maxLavenderRunPx} (lamp/column scale bug)`);
  }
  if (metrics.orangeCount > gates.maxOrangeCount && metrics.orangeDensity > gates.maxOrangeDensity) {
    failures.push(`compact orange blob count=${metrics.orangeCount} density=${metrics.orangeDensity} (giant sign regression)`);
  }
  if (metrics.blueColumnPixels > gates.maxBlueColumnPixels) {
    failures.push(`blue sidewalk pixels ${metrics.blueColumnPixels} > ${gates.maxBlueColumnPixels} (facade module on curb)`);
  }
  if (metrics.darkRoadShare > gates.maxDarkRoadShare) {
    failures.push(`dark road share ${metrics.darkRoadShare} > ${gates.maxDarkRoadShare} (unlit black road boxes)`);
  }
  return { ok: failures.length === 0, failures };
}
