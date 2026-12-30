/**
 * Real clouds, photographed from space every ten minutes. White is high cloud. At night, blue is low cloud.
 * EUMETSAT covers Europe and Africa, and NOAA (through NASA) covers the Americas. Both allow sites that earn money.
 */
import type { LatLon } from '../geo/local';

interface Source { credit: string; link: string; image(bbox: string, px: number, time: string): string; times(signal?: AbortSignal): Promise<[number, number][]> }
export interface Frame { t: number; url: string }
/** South-west and north-east corners. */
export type Box = [[number, number], [number, number]];

const R = 6378137, MIN = 60e3, RAD = Math.PI / 180;
const iso = (t: number) => new Date(t).toISOString().replace('.000', '');
const text = async (url: string, signal?: AbortSignal) => {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Satellite: ${res.status}`);
  return res.text();
};

const europe: Source = {
  credit: `Contains modified EUMETSAT Meteosat data ${new Date().getUTCFullYear()}`, link: 'https://view.eumetsat.int/',
  image: (bbox, px, time) => `https://view.eumetsat.int/geoserver/wms?service=WMS&version=1.3.0&request=GetMap&layers=mtg_fd:rgb_geocolour&styles=&crs=EPSG:3857&bbox=${bbox}&width=${px}&height=${px}&format=image/jpeg&time=${time}`,
  times: async (signal) => parseTimes(await text('https://view.eumetsat.int/geoserver/mtg_fd/rgb_geocolour/ows?service=WMS&version=1.3.0&request=GetCapabilities', signal)),
};
const americas = (side: 'East' | 'West'): Source => ({
  credit: 'NOAA GOES, served by NASA GIBS', link: 'https://earthdata.nasa.gov/gibs',
  image: (bbox, px, time) => `https://gibs.earthdata.nasa.gov/wms/epsg3857/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0&LAYERS=GOES-${side}_ABI_GeoColor&STYLES=&CRS=EPSG:3857&BBOX=${bbox}&WIDTH=${px}&HEIGHT=${px}&FORMAT=image/jpeg&TIME=${time}`,
  times: async (signal) => {
    const day = (ago: number) => new Date(Date.now() - ago * 864e5).toISOString().slice(0, 10);
    return parseTimes(await text(`https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/1.0.0/GOES-${side}_ABI_GeoColor/default/GoogleMapsCompatible_Level7/all/${day(1)}--${day(-1)}.xml`, signal));
  },
});

/** Both services list the pictures they hold as start/end/step. Gaps happen, and a missing picture comes back black. */
export function parseTimes(xml: string): [number, number][] {
  const spans = [...xml.matchAll(/(\d{4}-\d\d-\d\d(?:T[\d:.]+Z)?)\/(\d{4}-\d\d-\d\dT[\d:.]+Z)\/PT10M/g)].map((m): [number, number] => [Date.parse(m[1]), Date.parse(m[2])]);
  if (!spans.length) throw new Error('Satellite: no times listed');
  return spans;
}
/** One picture every ten minutes over the last two hours, oldest first, always ending with the newest. */
export function pickTimes(spans: [number, number][]): number[] {
  const last = Math.max(...spans.map((s) => s[1]));
  return Array.from({ length: 13 }, (_, i) => last - (12 - i) * 10 * MIN).filter((t) => spans.some(([a, b]) => t >= a && t <= b));
}

export function sourceFor(p: LatLon): Source | null {
  if (Math.abs(p.lat) > 62) return null; // seen too much from the side to be useful
  if (p.lon > -30 && p.lon < 55) return europe;
  if (p.lon >= -105 && p.lon <= -30) return americas('East');
  if (p.lon < -105 && p.lon > -170) return americas('West');
  return null;
}

/** A square on the web map around a place, reaching `reach` metres each way on the ground. It never runs off the edge of the world. */
export function boxAround(p: LatLon, reach: number): { box: Box; bbox: string } {
  const EDGE = Math.PI * R, half = Math.min(EDGE, reach / Math.cos(p.lat * RAD));
  const keep = (v: number) => Math.min(EDGE - half, Math.max(half - EDGE, v));
  const x = keep(R * p.lon * RAD), y = keep(R * Math.asinh(Math.tan(p.lat * RAD)));
  const lat = (v: number) => Math.atan(Math.sinh(v / R)) / RAD, lon = (v: number) => v / R / RAD;
  return { box: [[lat(y - half), lon(x - half)], [lat(y + half), lon(x + half)]], bbox: [x - half, y - half, x + half, y + half].map((v) => Math.round(v)).join(',') };
}

/** The last two hours around a place, oldest first. The area is about 1,200 km each way, enough for most countries. */
export async function satelliteFrames(p: LatLon, px: number, signal?: AbortSignal): Promise<{ box: Box; frames: Frame[]; credit: string; link: string }> {
  const s = sourceFor(p);
  if (!s) throw new Error('Satellite: not covered');
  // Rounded to about 10 km, so the request does not give away your exact spot.
  const { box, bbox } = boxAround({ lat: Math.round(p.lat * 10) / 10, lon: Math.round(p.lon * 10) / 10 }, 1200e3);
  const frames = pickTimes(await s.times(signal)).map((t) => ({ t, url: s.image(bbox, px, iso(t)) }));
  return { box, frames, credit: s.credit, link: s.link };
}

/** Fetches one picture ahead of showing it. Null if it fails, or is blank: a listed picture is sometimes all black. */
export async function loadFrame(f: Frame): Promise<Frame | null> {
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    // Not decode(), which waits for as long as the page is in a background tab.
    await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = f.url; });
    const c = document.createElement('canvas');
    c.width = c.height = 32;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0, 32, 32);
    return isBlank(ctx.getImageData(0, 0, 32, 32).data) ? null : f;
  } catch { return null; }
}
/** More than half black. Even open sea at night is a dark blue or grey, not black. */
export function isBlank(rgba: ArrayLike<number>): boolean {
  let black = 0;
  for (let i = 0; i < rgba.length; i += 4) if (rgba[i] + rgba[i + 1] + rgba[i + 2] < 12) black++;
  return black > rgba.length / 8;
}
