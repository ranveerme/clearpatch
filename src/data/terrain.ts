/** Distant hills, from the open Terrarium elevation tiles on AWS. */
import type { LatLon } from '../geo/local';
import { LocalFrame } from '../geo/local';
import type { Sampler } from './raster';

const Z = 11;
const SIZE = 256;

export async function fetchTerrain(site: LatLon, signal?: AbortSignal): Promise<Sampler> {
  const n = 2 ** Z;
  const px = (p: LatLon) => ({
    x: ((p.lon + 180) / 360) * n * SIZE,
    y: ((1 - Math.asinh(Math.tan((p.lat * Math.PI) / 180)) / Math.PI) / 2) * n * SIZE,
  });
  const c = px(site);
  const tx = Math.floor(c.x / SIZE) - 1, ty = Math.floor(c.y / SIZE) - 1;
  const canvas = new OffscreenCanvas(3 * SIZE, 3 * SIZE);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  await Promise.all(Array.from({ length: 9 }, async (_, i) => {
    const dx = i % 3, dy = Math.floor(i / 3);
    const res = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${Z}/${(tx + dx + n) % n}/${ty + dy}.png`, { signal });
    if (!res.ok) throw new Error('Terrain tiles unavailable');
    ctx.drawImage(await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none' }), dx * SIZE, dy * SIZE);
  }));
  const d = ctx.getImageData(0, 0, 3 * SIZE, 3 * SIZE).data;
  return (p) => {
    const q = px(p);
    const x = Math.floor(q.x - tx * SIZE), y = Math.floor(q.y - ty * SIZE);
    if (x < 0 || y < 0 || x >= 3 * SIZE || y >= 3 * SIZE) return null;
    const i = (y * 3 * SIZE + x) * 4;
    return d[i] * 256 + d[i + 1] + d[i + 2] / 256 - 32768;
  };
}

/** Elevation angle of the hills in each direction, allowing for the Earth's curve. */
export function terrainHorizon(site: LatLon, sample: Sampler, bins: number, eyeHeight: number): Float32Array {
  const frame = new LocalFrame(site);
  const eye = (sample(site) ?? 0) + eyeHeight;
  const out = new Float32Array(bins);
  for (let b = 0; b < bins; b++) {
    const az = ((b + 0.5) / bins) * 2 * Math.PI;
    let best = 0;
    // Start at 400 m: closer than that, the coarse tiles are less reliable than flat ground.
    for (let d = 400; d < 16000; d *= 1.02) {
      const h = sample(frame.toLatLon(Math.sin(az) * d, Math.cos(az) * d));
      if (h === null) break;
      const drop = (d * d * 0.87) / (2 * 6371000);
      best = Math.max(best, Math.atan2(h - drop - eye, d));
    }
    out[b] = (best * 180) / Math.PI;
  }
  return out;
}
