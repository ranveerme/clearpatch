/** Cloud forecast from MET Norway. It covers the world, needs no key, and may be used on sites that earn money. */
import type { LatLon } from '../geo/local';

/**
 * Times in milliseconds, and how much of the sky is covered: 0 is clear, 1 is overcast.
 * `around` holds the low, middle and high cloud at nine places: a 3 x 3 grid centred on you, from the south-west.
 */
export interface Clouds { t: number[]; cover: (number | null)[]; around?: Layers[][] }
export type Layers = [low: number, mid: number, high: number];

interface Details { cloud_area_fraction?: number; cloud_area_fraction_low?: number; cloud_area_fraction_medium?: number; cloud_area_fraction_high?: number }
interface Forecast { properties: { timeseries: { time: string; data: { instant: { details: Details } } }[] } }

/** How far apart the nine places are. High cloud seen 20 degrees up is about this far away. */
const APART = 25;
/** Typical heights of the three layers, in kilometres. */
const HEIGHTS = [1.2, 4, 9];
const RAD = Math.PI / 180;

export async function loadClouds(site: LatLon, signal?: AbortSignal): Promise<Clouds> {
  const get = async (north: number, east: number): Promise<Forecast> => {
    // Two decimals is about a kilometre: plenty for weather, and it keeps your exact garden out of the request.
    const q = new URLSearchParams({
      lat: (site.lat + (north * APART) / 111.2).toFixed(2),
      lon: ((((site.lon + (east * APART) / (111.2 * Math.cos(site.lat * RAD)) + 540) % 360) - 180)).toFixed(2),
    });
    const res = await fetch(`https://api.met.no/weatherapi/locationforecast/2.0/complete?${q}`, { signal });
    if (!res.ok) throw new Error(`Cloud forecast: ${res.status}`);
    return res.json();
  };
  const jobs = [-1, 0, 1].flatMap((n) => [-1, 0, 1].map((e) => get(n, e)));
  const got = await Promise.allSettled(jobs);
  const here = got[4];
  if (here.status === 'rejected') throw here.reason;
  const clouds = parseForecast(here.value);
  // Without all nine, fall back to one figure for the whole sky.
  const all = got.flatMap((g) => (g.status === 'fulfilled' ? [g.value] : []));
  return all.length === 9 ? { ...clouds, around: layersAt(all, clouds.t) ?? undefined } : clouds;
}

/** Every hour for about two and a half days, then every six hours. */
export function parseForecast(f: Forecast): Clouds {
  const s = f.properties.timeseries;
  return { t: s.map((x) => Date.parse(x.time)), cover: s.map((x) => { const c = x.data.instant.details.cloud_area_fraction; return c === undefined ? null : c / 100; }) };
}

/** Lines the nine forecasts up in time. Null if one of them lacks a time or a layer. */
export function layersAt(places: Forecast[], times: number[]): Layers[][] | null {
  const maps = places.map((f) => new Map(f.properties.timeseries.map((x) => [Date.parse(x.time), x.data.instant.details])));
  const out: Layers[][] = [];
  for (const t of times) {
    const row: Layers[] = [];
    for (const m of maps) {
      const d = m.get(t), l = [d?.cloud_area_fraction_low, d?.cloud_area_fraction_medium, d?.cloud_area_fraction_high];
      if (l.some((v) => v === undefined)) return null;
      row.push(l.map((v) => v! / 100) as Layers);
    }
    out.push(row);
  }
  return out;
}

/**
 * Cover in one direction. Looking low to the north, you see high cloud that is really over the next county,
 * so each layer is read from the place where your line of sight meets it.
 */
export function layersToward(places: Layers[], az: number, alt: number): number {
  let clear = 1;
  for (let k = 0; k < 3; k++) {
    const far = HEIGHTS[k] / Math.tan(Math.max(8, Math.min(90, alt)) * RAD) / APART;
    const x = Math.min(2, Math.max(0, 1 + far * Math.sin(az * RAD))), y = Math.min(2, Math.max(0, 1 + far * Math.cos(az * RAD)));
    const x0 = Math.min(1, Math.floor(x)), y0 = Math.min(1, Math.floor(y)), fx = x - x0, fy = y - y0;
    const v = (i: number, j: number) => places[j * 3 + i][k];
    clear *= 1 - ((v(x0, y0) * (1 - fx) + v(x0 + 1, y0) * fx) * (1 - fy) + (v(x0, y0 + 1) * (1 - fx) + v(x0 + 1, y0 + 1) * fx) * fy);
  }
  return 1 - clear;
}

/** Cover at any moment, blended between the forecast times. Null when the forecast does not reach that far. */
export function coverAt(c: Clouds, t: number): number | null {
  const i = c.t.findIndex((x) => x > t) - 1;
  if (i < 0) return null;
  const a = c.cover[i], b = c.cover[i + 1];
  return a === null || b === null ? null : a + ((b - a) * (t - c.t[i])) / (c.t[i + 1] - c.t[i]);
}

/** Give a direction for the cloud there, or leave it out for the whole sky. */
export type Cover = (t: number, az?: number, alt?: number) => number;

/**
 * The forecast for one night, or null unless it covers all of it.
 * It starts at the current hour, so for a night already under way the hours before that use its first value.
 */
export function nightCover(c: Clouds | null, from: number, to: number): Cover | null {
  if (!c?.t.length || to <= c.t[0]) return null;
  const at = (t: number) => coverAt(c, Math.max(t, c.t[0]));
  for (let t = from; t < to; t += 1800e3) if (at(t) === null) return null;
  if (at(to) === null) return null;
  return (when, az, alt) => {
    const t = Math.min(to, Math.max(from, when, c.t[0]));
    if (az === undefined || alt === undefined || !c.around) return at(t) ?? 0;
    const i = Math.max(0, c.t.findIndex((x) => x > t) - 1), k = (t - c.t[i]) / (c.t[i + 1] - c.t[i]);
    return layersToward(c.around[i], az, alt) * (1 - k) + layersToward(c.around[i + 1], az, alt) * k;
  };
}

/** Average cover, and the longest stretch of an hour or more that stays mostly clear. */
export function summarise(cover: Cover, from: number, to: number): { average: number; clearest: { from: number; to: number } | null } {
  const STEP = 600e3;
  let sum = 0, n = 0, start: number | null = null, best: { from: number; to: number } | null = null;
  for (let t = from; t <= to; t += STEP) {
    const c = cover(t);
    sum += c; n++;
    if (c > 0.3) { start = null; continue; }
    start ??= t;
    const end = t + STEP > to ? to : t;
    if (end - start >= 3600e3 && (!best || end - start > best.to - best.from)) best = { from: start, to: end };
  }
  return { average: n ? sum / n : 0, clearest: best };
}

/** The clearest and cloudiest sides of the sky between two times, or null when there is little to choose. */
export function bestSide(cover: Cover, from: number, to: number): { clear: number; cloudy: number } | null {
  const sides = Array.from({ length: 8 }, (_, i) => {
    let sum = 0;
    for (let k = 0; k <= 12; k++) sum += cover(from + ((to - from) * k) / 12, i * 45, 35);
    return sum / 13;
  });
  const lo = Math.min(...sides), hi = Math.max(...sides);
  return hi - lo < 0.15 ? null : { clear: sides.indexOf(lo) * 45, cloudy: sides.indexOf(hi) * 45 };
}
