/** WGS84 latitude/longitude to British National Grid, using a condensed OSTN15 shift grid. */
import grid from './ostn15.json';
import type { LatLon } from './local';

const RAD = Math.PI / 180;

/** Transverse Mercator on the Airy 1830 ellipsoid (OSGB36 lat/lon in, metres out). */
export function projectOsgb36(latDeg: number, lonDeg: number): { e: number; n: number } {
  const a = 6377563.396, b = 6356256.909, F0 = 0.9996012717;
  const lat0 = 49 * RAD, lon0 = -2 * RAD, N0 = -100000, E0 = 400000;
  const e2 = 1 - (b * b) / (a * a);
  const n = (a - b) / (a + b);
  const p = latDeg * RAD;
  const s = Math.sin(p), c = Math.cos(p), t2 = Math.tan(p) ** 2;
  const nu = (a * F0) / Math.sqrt(1 - e2 * s * s);
  const rho = (a * F0 * (1 - e2)) / (1 - e2 * s * s) ** 1.5;
  const eta2 = nu / rho - 1;
  const dp = p - lat0, sp = p + lat0;
  const M = b * F0 * (
    (1 + n + (5 / 4) * n ** 2 + (5 / 4) * n ** 3) * dp
    - (3 * n + 3 * n ** 2 + (21 / 8) * n ** 3) * Math.sin(dp) * Math.cos(sp)
    + ((15 / 8) * n ** 2 + (15 / 8) * n ** 3) * Math.sin(2 * dp) * Math.cos(2 * sp)
    - (35 / 24) * n ** 3 * Math.sin(3 * dp) * Math.cos(3 * sp)
  );
  const l = lonDeg * RAD - lon0;
  const N = M + N0
    + (nu / 2) * s * c * l ** 2
    + (nu / 24) * s * c ** 3 * (5 - t2 + 9 * eta2) * l ** 4
    + (nu / 720) * s * c ** 5 * (61 - 58 * t2 + t2 * t2) * l ** 6;
  const E = E0
    + nu * c * l
    + (nu / 6) * c ** 3 * (nu / rho - t2) * l ** 3
    + (nu / 120) * c ** 5 * (5 - 18 * t2 + t2 * t2 + 14 * eta2 - 58 * t2 * eta2) * l ** 5;
  return { e: E, n: N };
}

function shift(lat: number, lon: number): { dLat: number; dLon: number } | null {
  const fi = (lat - grid.lat0) / grid.step, fj = (lon - grid.lon0) / grid.step;
  const i = Math.floor(fi), j = Math.floor(fj);
  if (i < 0 || j < 0 || i >= grid.nLat - 1 || j >= grid.nLon - 1) return null;
  const u = fi - i, v = fj - j, k = i * grid.nLon + j;
  const mix = (g: number[]) =>
    (1 - u) * ((1 - v) * g[k] + v * g[k + 1]) + u * ((1 - v) * g[k + grid.nLon] + v * g[k + grid.nLon + 1]);
  return { dLat: mix(grid.dLat) / 3600, dLon: mix(grid.dLon) / 3600 };
}

/** Returns null outside Great Britain. */
export function wgs84ToBng(p: LatLon): { e: number; n: number } | null {
  const s = shift(p.lat, p.lon);
  return s && projectOsgb36(p.lat - s.dLat, p.lon - s.dLon);
}
