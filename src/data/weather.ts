/** Hourly cloud forecast from Open-Meteo. No key needed. */
import type { LatLon } from '../geo/local';

/** Hours in milliseconds, and how much of the sky is covered: 0 is clear, 1 is overcast. */
export interface Clouds { t: number[]; cover: (number | null)[] }

export async function loadClouds(site: LatLon, signal?: AbortSignal): Promise<Clouds> {
  // Two decimals is about a kilometre: plenty for weather, and it keeps your exact garden out of the request.
  const q = new URLSearchParams({
    latitude: site.lat.toFixed(2), longitude: site.lon.toFixed(2),
    hourly: 'cloud_cover', timeformat: 'unixtime', timezone: 'GMT', past_days: '2', forecast_days: '16',
  });
  const res = await fetch(`https://api.open-meteo.com/v1/forecast?${q}`, { signal });
  if (!res.ok) throw new Error(`Cloud forecast: ${res.status}`);
  const { hourly } = await res.json() as { hourly: { time: number[]; cloud_cover: (number | null)[] } };
  return { t: hourly.time.map((s) => s * 1000), cover: hourly.cloud_cover.map((c) => (c === null ? null : c / 100)) };
}

/** Cover at any moment, blended between the hours. Null when the forecast does not reach that far. */
export function coverAt(c: Clouds, t: number): number | null {
  const i = c.t.findIndex((x) => x > t) - 1;
  if (i < 0) return null;
  const a = c.cover[i], b = c.cover[i + 1];
  return a === null || b === null ? null : a + ((b - a) * (t - c.t[i])) / (c.t[i + 1] - c.t[i]);
}

export type Cover = (t: number) => number;

/** The forecast for one night, or null unless it covers all of it. */
export function nightCover(c: Clouds | null, from: number, to: number): Cover | null {
  if (!c) return null;
  for (let t = from; t < to; t += 1800e3) if (coverAt(c, t) === null) return null;
  if (coverAt(c, to) === null) return null;
  return (t) => coverAt(c, Math.min(to, Math.max(from, t))) ?? 0;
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
