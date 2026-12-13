import { MathUtils } from 'three';

type HorizontalPoint = { x: number; z: number };

/** The walk corridor searches locally during movement and across the route after a camera jump. */
export function nearestWalkAnchor(
  position: HorizontalPoint,
  routeLength: number,
  sample: (distance: number) => HorizontalPoint,
  anchor?: number,
): number {
  const end = Math.min(Math.max(8, routeLength - 8), (anchor ?? routeLength) + 48);
  const start = Math.min(end, Math.max(8, (anchor ?? 8) - 48));
  let best = start;
  let bestDistance = Infinity;
  for (let distance = start; ; distance = Math.min(distance + 8, end)) {
    const point = sample(distance);
    const dx = position.x - point.x;
    const dz = position.z - point.z;
    const squaredDistance = dx * dx + dz * dz;
    if (squaredDistance < bestDistance) {
      bestDistance = squaredDistance;
      best = distance;
    }
    if (distance === end) return best;
  }
}

/** Fraction of the lateral pull from the approach start to the final curb inset. */
export function curbApproach(distance: number, stop: number, leadIn: number, inset: number): number {
  return MathUtils.smoothstep(distance, stop - leadIn, stop - inset);
}
