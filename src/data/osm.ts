/** Buildings, single trees, woods and hedges from OpenStreetMap. */
import type { LatLon } from '../geo/local';

/** The first server welcomes sites that earn money, so it goes first. The second is a backup for when it is down. */
const SERVERS = [
  { url: 'https://overpass.private.coffee/api/interpreter', wait: 6000 },
  { url: 'https://overpass-api.de/api/interpreter', wait: 15000 },
];

export interface OsmShape { kind: 'building' | 'wood' | 'hedge'; height: number; ring: LatLon[] }
export interface OsmTree { at: LatLon; height: number; radius: number }
export interface OsmData { shapes: OsmShape[]; trees: OsmTree[] }

interface Element {
  type: 'node' | 'way' | 'relation';
  lat?: number; lon?: number;
  tags?: Record<string, string>;
  geometry?: LatLon[];
  members?: { role: string; geometry?: LatLon[] }[];
}

const metres = (s?: string) => {
  const v = parseFloat(s ?? '');
  if (!Number.isFinite(v) || v <= 0) return null;
  return /ft|'/.test(s!) ? v * 0.3048 : v;
};

export function buildingHeight(t: Record<string, string>): number {
  const tagged = metres(t.height);
  if (tagged) return tagged;
  const levels = metres(t['building:levels']);
  if (levels) return levels * 2.8 + (metres(t['roof:levels']) ?? 0.7) * 2.5;
  if (/^(garage|garages|shed|carport|greenhouse|hut|kiosk)$/.test(t.building)) return 3;
  if (/^(bungalow|cabin|static_caravan)$/.test(t.building)) return 5;
  if (/^(apartments|office|hotel|hospital)$/.test(t.building)) return 14;
  return 8;
}

export function parseOverpass(elements: Element[]): OsmData {
  const out: OsmData = { shapes: [], trees: [] };
  for (const el of elements) {
    const t = el.tags ?? {};
    if (el.type === 'node' && t.natural === 'tree') {
      const height = metres(t.height) ?? 8;
      const crown = metres(t.diameter_crown);
      out.trees.push({ at: { lat: el.lat!, lon: el.lon! }, height, radius: crown ? crown / 2 : Math.min(5, height * 0.3) });
      continue;
    }
    const rings = el.geometry ? [el.geometry] : (el.members ?? []).filter((m) => m.role === 'outer' && m.geometry).map((m) => m.geometry!);
    for (const ring of rings) {
      if (t.building) out.shapes.push({ kind: 'building', height: buildingHeight(t), ring });
      else if (t.barrier === 'hedge') out.shapes.push({ kind: 'hedge', height: metres(t.height) ?? 2, ring });
      else out.shapes.push({ kind: 'wood', height: metres(t.height) ?? 12, ring });
    }
  }
  return out;
}

export async function fetchOsm(site: LatLon, radius: number, signal?: AbortSignal): Promise<OsmData> {
  const at = `(around:${Math.round(radius)},${site.lat.toFixed(6)},${site.lon.toFixed(6)})`;
  const query = `[out:json][timeout:20];(way[building]${at};relation[building]${at};node[natural=tree]${at};`
    + `way[natural=wood]${at};way[landuse=forest]${at};way[barrier=hedge]${at};);out tags geom;`;
  let last: unknown;
  for (const { url, wait } of SERVERS) {
    try {
      const res = await fetch(url, {
        method: 'POST', body: new URLSearchParams({ data: query }),
        signal: AbortSignal.any([AbortSignal.timeout(wait), ...(signal ? [signal] : [])]),
      });
      if (!res.ok) throw new Error(`Overpass ${res.status}`);
      return parseOverpass((await res.json()).elements);
    } catch (err) {
      if (signal?.aborted) throw err;
      last = err;
    }
  }
  throw last;
}
