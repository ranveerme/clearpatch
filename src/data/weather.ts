/** Cloud forecast from MET Norway. It covers the world, needs no key, and may be used on sites that earn money. */
import type { LatLon } from '../geo/local';

/** Times in milliseconds, and how much of the sky is covered: 0 is clear, 1 is overcast. */
export interface Clouds { t: number[]; cover: (number | null)[] }

interface Forecast { properties: { timeseries: { time: string; data: { instant: { details: { cloud_area_fraction?: number } } } }[] } }

export async function loadClouds(site: LatLon, signal?: AbortSignal): Promise<Clouds> {
  // Two decimals is about a kilometre: plenty for weather, and it keeps your exact garden out of the request.
  const q = new URLSearchParams({ lat: site.lat.toFixed(2), lon: site.lon.toFixed(2) });
  const res = await fetch(`https://api.met.no/weatherapi/locationforecast/2.0/compact?${q}`, { signal });
  if (!res.ok) throw new Error(`Cloud forecast: ${res.status}`);
  return parseForecast(await res.json());
}

/** Every hour for about two and a half days, then every six hours. */
export function parseForecast(f: Forecast): Clouds {
  const s = f.properties.timeseries;
  return { t: s.map((x) => Date.parse(x.time)), cover: s.map((x) => { const c = x.data.instant.details.cloud_area_fraction; return c === undefined ? null : c / 100; }) };
}

/** Cover at any moment, blended between the forecast times. Null when the forecast does not reach that far. */
export function coverAt(c: Clouds, t: number): number | null {
  const i = c.t.findIndex((x) => x > t) - 1;
  if (i < 0) return null;
  const a = c.cover[i], b = c.cover[i + 1];
  return a === null || b === null ? null : a + ((b - a) * (t - c.t[i])) / (c.t[i + 1] - c.t[i]);
}

export type Cover = (t: number) => number;

/**
 * The forecast for one night, or null unless it covers all of it.
 * It starts at the current hour, so for a night already under way the hours before that use its first value.
 */
export function nightCover(c: Clouds | null, from: number, to: number): Cover | null {
  if (!c?.t.length || to <= c.t[0]) return null;
  const at = (t: number) => coverAt(c, Math.max(t, c.t[0]));
  for (let t = from; t < to; t += 1800e3) if (at(t) === null) return null;
  if (at(to) === null) return null;
  return (t) => at(Math.min(to, Math.max(from, t))) ?? 0;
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
