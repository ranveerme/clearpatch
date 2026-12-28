/** One picture of everything standing around the tripod, whichever sources it came from. */
import { LocalFrame, type LatLon } from '../geo/local';
import type { Sampler } from '../data/raster';
import type { OsmData } from '../data/osm';

export const RADIUS = 150;
export const SIZE = RADIUS * 2 + 1;

export const Kind = { Open: 0, Tree: 1, Building: 2, Hill: 3 } as const;
export type Kind = (typeof Kind)[keyof typeof Kind];

/** Something the user added or removed, because maps are never fully up to date. */
export interface Edit extends LatLon { id: string; type: 'tree' | 'building' | 'clear'; radius: number; height: number }

export interface Surface {
  site: LatLon;
  frame: LocalFrame;
  /** Bare ground, metres relative to the ground at the tripod. Row 0 is the south edge. */
  ground: Float32Array;
  /** Height of whatever stands on that ground. */
  height: Float32Array;
  kind: Uint8Array;
}

export interface Sources {
  surface?: Sampler | null;
  ground?: Sampler | null;
  vegetation?: Sampler | null;
  canopy?: Sampler | null;
  osm?: OsmData | null;
}

export const cell = (x: number, y: number) => (Math.round(y) + RADIUS) * SIZE + Math.round(x) + RADIUS;
export const inside = (x: number, y: number) => Math.abs(x) <= RADIUS && Math.abs(y) <= RADIUS;

function fillPolygon(ring: { x: number; y: number }[], paint: (i: number) => void) {
  let y0 = Infinity, y1 = -Infinity;
  for (const p of ring) { y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
  for (let y = Math.max(-RADIUS, Math.ceil(y0)); y <= Math.min(RADIUS, Math.floor(y1)); y++) {
    const xs: number[] = [];
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i], b = ring[j];
      if (a.y > y !== b.y > y) xs.push(a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      for (let x = Math.max(-RADIUS, Math.ceil(xs[k])); x <= Math.min(RADIUS, Math.floor(xs[k + 1])); x++) paint(cell(x, y));
    }
  }
}

function eachInDisc(cx: number, cy: number, r: number, fn: (i: number, d: number) => void) {
  for (let y = Math.ceil(cy - r); y <= cy + r; y++) for (let x = Math.ceil(cx - r); x <= cx + r; x++) {
    const d = Math.hypot(x - cx, y - cy);
    if (d <= r && inside(x, y)) fn(cell(x, y), d);
  }
}

export function buildSurface(site: LatLon, src: Sources, edits: Edit[] = []): Surface {
  const frame = new LocalFrame(site);
  const n = SIZE * SIZE;
  const ground = new Float32Array(n), height = new Float32Array(n), kind = new Uint8Array(n);
  const isBuilding = new Uint8Array(n);
  const osm = src.osm;
  const scanned = !!(src.surface && src.ground);
  const base = src.ground?.(site) ?? 0;

  for (const s of osm?.shapes ?? []) {
    const ring = s.ring.map((p) => frame.toLocal(p));
    if (s.kind === 'building') {
      fillPolygon(ring, (i) => {
        isBuilding[i] = 1;
        if (!scanned) { height[i] = Math.max(height[i], s.height); kind[i] = Kind.Building; }
      });
    } else if (!scanned && s.kind === 'wood' && !src.canopy) {
      fillPolygon(ring, (i) => { if (!isBuilding[i]) { height[i] = s.height; kind[i] = Kind.Tree; } });
    } else if (!scanned && s.kind === 'hedge') {
      for (let k = 1; k < ring.length; k++) {
        const a = ring[k - 1], b = ring[k], len = Math.hypot(b.x - a.x, b.y - a.y);
        for (let d = 0; d <= len; d += 0.5) {
          const x = a.x + ((b.x - a.x) * d) / (len || 1), y = a.y + ((b.y - a.y) * d) / (len || 1);
          if (inside(x, y) && height[cell(x, y)] < s.height) { height[cell(x, y)] = s.height; kind[cell(x, y)] = Kind.Tree; }
        }
      }
    }
  }

  if (scanned) {
    for (let y = -RADIUS; y <= RADIUS; y++) for (let x = -RADIUS; x <= RADIUS; x++) {
      const p = frame.toLatLon(x, y), i = cell(x, y);
      const g = src.ground!(p), s = src.surface!(p);
      if (g === null) continue;
      ground[i] = g - base;
      const h = s === null ? 0 : s - g;
      if (h < 0.8) continue;
      height[i] = h;
      const veg = src.vegetation?.(p);
      // Map footprints are missing for plenty of houses, so also trust the scan's own plant layer.
      // That layer skips plants under 2.5 m, and low things in gardens are mostly hedges and shrubs.
      const plant = !isBuilding[i] && (veg == null || veg > 0.5 || h < 2.5);
      kind[i] = plant ? Kind.Tree : Kind.Building;
    }
  } else {
    if (src.canopy) {
      for (let y = -RADIUS; y <= RADIUS; y++) for (let x = -RADIUS; x <= RADIUS; x++) {
        const i = cell(x, y), h = src.canopy(frame.toLatLon(x, y));
        if (h !== null && h >= 1.5 && h > height[i]) { height[i] = h; kind[i] = Kind.Tree; }
      }
    }
    for (const t of osm?.trees ?? []) {
      const c = frame.toLocal(t.at);
      eachInDisc(c.x, c.y, t.radius, (i, d) => {
        // Where the tree map already sees this tree, its measured height wins.
        if (kind[i] !== Kind.Open) return;
        height[i] = t.height * (1 - 0.4 * (d / t.radius) ** 2);
        kind[i] = Kind.Tree;
      });
    }
  }

  for (const e of edits) {
    const c = frame.toLocal(e);
    eachInDisc(c.x, c.y, e.radius, (i, d) => {
      if (e.type === 'clear') { height[i] = 0; kind[i] = Kind.Open; return; }
      const h = e.type === 'tree' ? e.height * (1 - 0.4 * (d / e.radius) ** 2) : e.height;
      if (h > height[i]) { height[i] = h; kind[i] = e.type === 'tree' ? Kind.Tree : Kind.Building; }
    });
  }
  return { site, frame, ground, height, kind };
}
