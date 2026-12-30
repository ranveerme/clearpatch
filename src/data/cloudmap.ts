/**
 * Forecast cloud for the whole world, every three hours, straight from ECMWF's open data. The forecast for your
 * own spot is built on the same model, so the two agree. It needs no key, and may be used on sites that earn money.
 * Everyone downloads the same files, so nothing about where you are is ever sent.
 */
import type { LatLon } from '../geo/local';
import type { Grid } from './grib';
import { boxAround, type Box } from './satellite';

const STORE = 'https://storage.googleapis.com/ecmwf-open-data';
export const FORECAST_CREDIT = 'Based on data and products of ECMWF';
export const FORECAST_LINK = 'https://www.ecmwf.int/en/forecasts/datasets/open-data';
const HOUR = 3600e3, STEP = 3, AHEAD = 120, LONGEST = 144;
/** Pixels each way. The grid is about 28 km, so more would add nothing. */
export const PX = 900;

/** The files for one moment. Runs start every six hours, and the file name counts hours from there. */
export function fileFor(run: number, t: number): string {
  const s = new Date(run).toISOString(), day = s.slice(0, 10).replace(/-/g, ''), hour = s.slice(11, 13);
  return `${STORE}/${day}/${hour}z/ifs/0p25/oper/${day}${hour}0000-${(t - run) / HOUR}h-oper-fc`;
}

/** Every third hour from the one we are in to five days ahead, as far as this run goes. */
export function forecastTimes(run: number, now: number): number[] {
  const first = run + Math.max(0, Math.floor((now - run) / HOUR / STEP)) * STEP * HOUR;
  const last = Math.min(run + LONGEST * HOUR, first + AHEAD * HOUR);
  return Array.from({ length: Math.max(0, (last - first) / HOUR / STEP + 1) }, (_, i) => first + i * STEP * HOUR);
}

/** The newest run that has finished uploading. Each takes seven or eight hours to appear. */
export async function newestRun(signal?: AbortSignal): Promise<number> {
  const latest = Math.floor(Date.now() / (6 * HOUR)) * 6 * HOUR;
  for (let k = 0; k < 8; k++) {
    const run = latest - k * 6 * HOUR;
    if ((await fetch(`${fileFor(run, run + LONGEST * HOUR)}.index`, { method: 'HEAD', signal })).ok) return run;
  }
  throw new Error('Cloud map: no recent forecast');
}

/** About 4,000 km each way: all of Europe, or the United States from coast to coast. */
export const forecastBox = (p: LatLon): Box => boxAround(p, 4000e3).box;

/** Each file holds many kinds of weather. The index says which bytes are the cloud. */
export function cloudBytes(index: string): [from: number, to: number] {
  for (const line of index.split('\n')) {
    if (!line.includes('"tcc"')) continue;
    const x = JSON.parse(line) as { param: string; _offset: number; _length: number };
    if (x.param === 'tcc') return [x._offset, x._offset + x._length - 1];
  }
  throw new Error('Cloud map: no cloud in this file');
}

/** Lays the grid out on the web map: white cloud, thicker where there is more of it. */
export function paintClouds(g: Grid, box: Box, px: number): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(px * px * 4), RAD = Math.PI / 180, v = g.values;
  const my = (lat: number) => Math.asinh(Math.tan(lat * RAD)), [[s, w], [n, e]] = box, top = my(n), tall = top - my(s);
  const cols = Array.from({ length: px }, (_, i) => {
    const x = ((((w + ((e - w) * (i + 0.5)) / px - g.west) % 360) + 360) % 360) / g.dLon, a = Math.floor(x) % g.nx;
    return [a, (a + 1) % g.nx, x - Math.floor(x)] as const;
  });
  for (let j = 0; j < px; j++) {
    const lat = Math.atan(Math.sinh(top - (tall * (j + 0.5)) / px)) / RAD;
    const y = Math.min(g.ny - 1.001, Math.max(0, (g.north - lat) / g.dLat)), row = Math.floor(y) * g.nx, fy = y - Math.floor(y);
    for (let i = 0; i < px; i++) {
      const [a, b, fx] = cols[i], o = (j * px + i) * 4;
      const cover = (v[row + a] * (1 - fx) + v[row + b] * fx) * (1 - fy) + (v[row + g.nx + a] * (1 - fx) + v[row + g.nx + b] * fx) * fy;
      out[o] = 226; out[o + 1] = 233; out[o + 2] = 238; out[o + 3] = 235 * cover;
    }
  }
  return out;
}

export interface Ask { id: number; file: string; box: Box }
export type Answer = { id: number; px: Uint8ClampedArray<ArrayBuffer> } | { id: number; error: string };

let worker: Worker | null = null, asked = 0;
const waiting = new Map<number, { ok: (px: Uint8ClampedArray<ArrayBuffer>) => void; no: (e: Error) => void }>();

/** One moment as a picture to lay over the map. The unpacking runs beside the page, so the map stays smooth. */
export async function loadMoment(run: number, t: number, box: Box): Promise<string> {
  if (!worker) {
    worker = new Worker(new URL('./cloudworker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }: MessageEvent<Answer>) => {
      const w = waiting.get(data.id);
      waiting.delete(data.id);
      if ('px' in data) w?.ok(data.px); else w?.no(new Error(data.error));
    };
    worker.onerror = (e) => { waiting.forEach((w) => w.no(new Error(e.message))); waiting.clear(); worker = null; };
  }
  const id = ++asked;
  const px = await new Promise<Uint8ClampedArray<ArrayBuffer>>((ok, no) => {
    waiting.set(id, { ok, no });
    worker!.postMessage({ id, file: fileFor(run, t), box } satisfies Ask);
  });
  const c = document.createElement('canvas');
  c.width = c.height = PX;
  c.getContext('2d')!.putImageData(new ImageData(px, PX, PX), 0, 0);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r));
  if (!blob) throw new Error('Cloud map: could not draw');
  return URL.createObjectURL(blob);
}
