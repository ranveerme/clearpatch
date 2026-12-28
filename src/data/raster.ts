import { fromArrayBuffer, fromUrl } from 'geotiff';
import type { LatLon } from '../geo/local';

/** Something you can ask "how high is it here?" Null means no data. */
export type Sampler = (p: LatLon) => number | null;

export interface Grid {
  data: ArrayLike<number>;
  width: number;
  height: number;
  /** Top-left corner and cell size, in the grid's own projection. */
  x0: number; y0: number; dx: number; dy: number;
}

export function sampleGrid(g: Grid, x: number, y: number): number | null {
  const col = Math.floor((x - g.x0) / g.dx);
  const row = Math.floor((g.y0 - y) / g.dy);
  if (col < 0 || row < 0 || col >= g.width || row >= g.height) return null;
  const v = g.data[row * g.width + col];
  return Number.isFinite(v) && v > -1000 && v < 9000 ? v : null;
}

export async function gridFromBuffer(buf: ArrayBuffer): Promise<Grid> {
  const img = await (await fromArrayBuffer(buf)).getImage();
  const bands = await img.readRasters();
  const [x0, , , y0] = img.getBoundingBox();
  const [rx, ry] = img.getResolution();
  return {
    data: bands[0] as ArrayLike<number>, width: img.getWidth(), height: img.getHeight(),
    x0, y0, dx: Math.abs(rx), dy: Math.abs(ry),
  };
}

/** Reads only the needed window of a huge cloud-hosted GeoTIFF. */
export async function gridWindowFromUrl(url: string, bbox: [number, number, number, number], signal?: AbortSignal): Promise<Grid> {
  const img = await (await fromUrl(url, {}, signal)).getImage();
  const [west, , , north] = img.getBoundingBox();
  const [rx, ry] = img.getResolution();
  const dx = Math.abs(rx), dy = Math.abs(ry);
  const c0 = Math.max(0, Math.floor((bbox[0] - west) / dx));
  const c1 = Math.min(img.getWidth(), Math.ceil((bbox[2] - west) / dx));
  const r0 = Math.max(0, Math.floor((north - bbox[3]) / dy));
  const r1 = Math.min(img.getHeight(), Math.ceil((north - bbox[1]) / dy));
  if (c1 <= c0 || r1 <= r0) throw new Error('Location is outside this file');
  const bands = await img.readRasters({ window: [c0, r0, c1, r1], signal });
  return { data: bands[0] as ArrayLike<number>, width: c1 - c0, height: r1 - r0, x0: west + c0 * dx, y0: north - r0 * dy, dx, dy };
}
