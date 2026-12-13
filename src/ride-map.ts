import type { Vector3 } from 'three';
import { AUSTIN_ROBOTAXI_GEOFENCE, project } from './geo';
import { routeMapPoint } from './logic';

function mapPoint(v: Vector3, overview = false) {
  return routeMapPoint(v.x, v.z, overview);
}

function geofencePath() {
  return AUSTIN_ROBOTAXI_GEOFENCE.map(([lon, lat], i) => {
    const [x, y] = mapPoint(project(lon, lat), true);
    return `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ') + 'Z';
}

function routeLine(route: readonly Vector3[], overview: boolean) {
  return route.map((v, i) => {
    const [x, y] = mapPoint(v, overview);
    return `${i ? 'L' : 'M'}${x},${y}`;
  }).join(' ');
}

// Both zoom levels share one route. Only the cab moves during the ride.
export function createRideMap(route: readonly Vector3[], pickup: Vector3, dropoff: Vector3) {
  const lines = [routeLine(route, false), routeLine(route, true)];
  const boundary = geofencePath();

  function markup(position: Vector3, overview: boolean, showRoute: boolean, dispatch: boolean) {
    const line = lines[Number(overview)];
    const [px, py] = mapPoint(position, overview);
    const [sx, sy] = mapPoint(pickup, overview);
    const [ex, ey] = mapPoint(dropoff, overview);
    const viewBox = dispatch && !overview ? `${sx - 75} ${sy - 25} 150 60` : '0 0 280 245';
    const stroke = overview ? 2 : 4.5;
    return `<div class="map"><svg viewBox="${viewBox}"><rect width="280" height="245" fill="#4a5661"/>
      ${overview ? `<path d="${boundary}" fill="#55627033" stroke="#7a8c88" stroke-width="1.2" stroke-dasharray="3 3"/>` : ''}
      <path d="${line}" stroke="${showRoute ? '#2ee6d6' : '#2ee6d644'}" stroke-width="${stroke}" fill="none" stroke-linecap="round"/>
      <circle cx="${sx}" cy="${sy}" r="7" fill="#243038" stroke="#f4f4f4" stroke-width="3"/>
      <circle cx="${sx}" cy="${sy}" r="2.2" fill="#2ee6d6"/>
      <rect x="${(ex - 5).toFixed(1)}" y="${(ey - 5).toFixed(1)}" width="10" height="10" fill="#f4f4f4"/>
      <circle data-cab="1" cx="${px}" cy="${py}" r="6.5" fill="#243038" stroke="#f4f4f4" stroke-width="3"/>
      <circle data-cab-core="1" cx="${px}" cy="${py}" r="2" fill="#2ee6d6"/></svg>
      <button class="map-expand" type="button" aria-label="Toggle map zoom">${overview ? '⊕' : '⌖'}</button></div>`;
  }

  function updateDots(position: Vector3, overview: boolean) {
    const [px, py] = mapPoint(position, overview);
    document.querySelectorAll('[data-cab],[data-cab-core]').forEach((node) => {
      node.setAttribute('cx', String(px));
      node.setAttribute('cy', String(py));
    });
  }

  return { markup, updateDots };
}
