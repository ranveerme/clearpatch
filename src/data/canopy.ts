/** Meta / World Resources Institute global tree-height map (v2, about 1 m). Trees only, no buildings. */
import type { LatLon } from '../geo/local';
import { gridWindowFromUrl, sampleGrid, type Sampler } from './raster';

const BASE: string = import.meta.env?.VITE_CANOPY_BASE ?? '/canopy';
const R = 6378137;
const mercator = (p: LatLon) => ({
  x: (R * p.lon * Math.PI) / 180,
  y: R * Math.asinh(Math.tan((p.lat * Math.PI) / 180)),
});

export function quadkey(p: LatLon, zoom: number): string {
  const n = 2 ** zoom, m = mercator(p), half = Math.PI * R;
  const x = Math.floor(((m.x + half) / (2 * half)) * n);
  const y = Math.floor(((half - m.y) / (2 * half)) * n);
  let key = '';
  for (let i = zoom - 1; i >= 0; i--) key += ((x >> i) & 1) + 2 * ((y >> i) & 1);
  return key;
}

export async function fetchCanopy(site: LatLon, radius: number, signal?: AbortSignal): Promise<Sampler> {
  const m = mercator(site);
  const r = (radius + 5) / Math.cos((site.lat * Math.PI) / 180);
  const url = new URL(`${BASE}/${quadkey(site, 10)}.tif`, globalThis.location?.href).href;
  const grid = await gridWindowFromUrl(url, [m.x - r, m.y - r, m.x + r, m.y + r], signal);
  return (p) => {
    const q = mercator(p);
    const v = sampleGrid(grid, q.x, q.y);
    return v === null || v > 120 ? null : v;
  };
}
