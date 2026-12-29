/** Works out which targets clear your skyline tonight, when, and how good each one is. */
import * as A from 'astronomy-engine';
import { blockerAt, horizonAt, type Horizon } from '../scene/horizon';
import type { Kind } from '../scene/surface';
import { summarise, type Cover } from '../data/weather';
import { altAz, bodyDirection, fromRaDec, skyRotation, toHorizontal, type Night } from './night';

export type TargetKind = 'galaxy' | 'nebula' | 'planetary' | 'cluster';

export interface Target {
  id: string; code: string; name: string | null; kind: TargetKind; type: string;
  ra: number; dec: number; maj: number; min: number; pa: number | null;
  mag: number | null; sb: number | null; con: string; famous: boolean;
}

export interface Rig { sensorW: number; sensorH: number; focal: number }
export const fieldOfView = (r: Rig) => ({
  w: (2 * Math.atan(r.sensorW / 2 / r.focal) * 180) / Math.PI,
  h: (2 * Math.atan(r.sensorH / 2 / r.focal) * 180) / Math.PI,
});

export interface PlanOptions { minAlt: number; margin: number; rig: Rig; /** Leave out to plan for a clear sky. */ cloud?: Cover | null }

export interface Point { t: number; alt: number; az: number; clear: boolean; dark: boolean }
export interface Window {
  from: Point;
  to: Point;
  /** What ends it. */
  end: { why: 'dawn' | 'low' | 'blocked'; blocker?: Kind };
}

export interface Plan {
  target: Target;
  path: Point[];
  windows: Window[];
  best: Window;
  minutes: number;
  peak: Point;
  /** When it crosses the north-south line, if that happens during the best window. */
  meridian: Point | null;
  moonSeparation: number;
  moonUp: boolean;
  /** Cloud along this target's own track, not the sky as a whole. */
  cover: Cover | null;
  /** Average cloud during the best window, 0 to 1. Null when cloud is left out. */
  cloud: number | null;
  /** The longest mostly clear stretch of the best window, if the forecast has one. */
  clearest: { from: number; to: number } | null;
  difficulty: 'Easy' | 'Moderate' | 'Hard';
  score: number;
}

const STEP = 5 * 60e3;
export const MIN_WINDOW = 30;

export interface Ephemeris { times: number[]; rot: number[][][]; dark: boolean[]; moonAlt: number[]; moonDir: [number, number, number][] }

export function ephemeris(night: Night): Ephemeris {
  const times: number[] = [];
  for (let t = Math.ceil(night.start.getTime() / STEP) * STEP; t <= night.end.getTime(); t += STEP) times.push(t);
  const rot = times.map((t) => skyRotation(new Date(t), night.observer));
  const moonDir = times.map((t) => bodyDirection(A.Body.Moon, new Date(t), night.observer));
  return {
    times, rot, moonDir,
    dark: times.map((t) => !!night.dark && t >= night.dark.from.getTime() && t <= night.dark.to.getTime()),
    moonAlt: moonDir.map((v, i) => altAz(toHorizontal(rot[i], v)).alt),
  };
}

export function pathOf(target: Pick<Target, 'ra' | 'dec'>, eph: Ephemeris, horizon: Horizon, o: Pick<PlanOptions, 'minAlt' | 'margin'>): Point[] {
  const v = fromRaDec(target.ra, target.dec);
  return eph.times.map((t, i) => {
    const { alt, az } = altAz(toHorizontal(eph.rot[i], v));
    return { t, alt, az, dark: eph.dark[i], clear: alt >= o.minAlt && alt >= horizonAt(horizon, az) + o.margin };
  });
}

export function findWindows(path: Point[], horizon: Horizon, minAlt: number): Window[] {
  const out: Window[] = [];
  let from: Point | null = null;
  path.forEach((p, i) => {
    const ok = p.clear && p.dark;
    if (ok && !from) from = p;
    const last = i === path.length - 1;
    if (from && (!ok || last)) {
      const end: Window['end'] = ok || !p.dark ? { why: 'dawn' }
        : p.alt < minAlt ? { why: 'low' }
        : { why: 'blocked', blocker: blockerAt(horizon, p.az) };
      out.push({ from, to: ok ? p : path[i - 1], end });
      from = null;
    }
  });
  return out.filter((w) => w.to.t - w.from.t >= MIN_WINDOW * 60e3);
}

const EASY_NEBULAE = new Set(['NGC1976', 'NGC6523', 'NGC6618', 'NGC6611', 'NGC6514', 'NGC2024']);

export function difficultyOf(t: Target): Plan['difficulty'] {
  if (t.kind === 'cluster' || EASY_NEBULAE.has(t.id)) return 'Easy';
  // Catalogue brightness is misleading for big nebulae, because the light is spread so thinly.
  if (t.kind === 'nebula' || t.sb === null) return t.famous ? 'Moderate' : 'Hard';
  // Big bright cores make M31 far easier than its average surface brightness suggests.
  if (t.mag !== null && t.mag <= 5) return 'Easy';
  return t.sb <= 22.8 ? 'Easy' : t.sb <= 23.7 ? 'Moderate' : 'Hard';
}

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));

/** How well the object fills the frame: 1 is ideal, near 0 is a speck. */
export function framing(t: Pick<Target, 'maj'>, rig: Rig): number {
  const f = fieldOfView(rig);
  const share = t.maj / 60 / Math.min(f.w, f.h);
  if (share > 1) return clamp(1 / share, 0.35, 1);
  return clamp(0.15 + share / 0.3, 0.15, 1);
}

export function planTarget(target: Target, night: Night, eph: Ephemeris, horizon: Horizon, o: PlanOptions): Plan | null {
  const path = pathOf(target, eph, horizon, o);
  const windows = findWindows(path, horizon, o.minAlt);
  if (!windows.length) return null;
  const cloudIn = (w: Window) => {
    const pts = path.filter((p) => p.t >= w.from.t && p.t <= w.to.t);
    return o.cloud ? pts.reduce((s, p) => s + o.cloud!(p.t, p.az, p.alt), 0) / pts.length : 0;
  };
  // Time you can use. The small remainder keeps targets in a sensible order on an overcast night.
  const usable = (w: Window) => ((w.to.t - w.from.t) / 60e3) * (1 - 0.95 * cloudIn(w));
  const best = windows.reduce((a, b) => (usable(b) > usable(a) ? b : a));
  const cloudy = cloudIn(best);
  const cover: Cover | null = o.cloud ? (t) => { const p = path[Math.min(path.length - 1, Math.max(0, Math.round((t - path[0].t) / STEP)))]; return o.cloud!(t, p.az, p.alt); } : null;
  const minutes = Math.round((best.to.t - best.from.t) / 60e3);
  const i0 = path.indexOf(best.from), i1 = path.indexOf(best.to);
  const span = path.slice(i0, i1 + 1);
  const peak = span.reduce((a, b) => (b.alt > a.alt ? b : a));

  // A highest point part-way through the window is where it crosses the north-south line.
  const meridian = peak !== span[0] && peak !== span[span.length - 1] ? peak : null;

  const v = fromRaDec(target.ra, target.dec);
  const mid = Math.round((i0 + i1) / 2);
  const m = eph.moonDir[mid];
  const moonSeparation = (Math.acos(clamp(v[0] * m[0] + v[1] * m[1] + v[2] * m[2], -1, 1)) * 180) / Math.PI;
  let up = 0;
  for (let i = i0; i <= i1; i++) if (eph.moonAlt[i] > 0) up++;
  const moonShare = up / span.length;

  const difficulty = difficultyOf(target);
  // Broken cloud also spoils frames, so it costs a little more than the time lost.
  const time = (1 - Math.exp(-usable(best) / 90)) * (1 - 0.5 * cloudy);
  const height = span.reduce((s, p) => s + Math.sin((p.alt * Math.PI) / 180), 0) / span.length;
  const ease = { Easy: 1, Moderate: 0.75, Hard: 0.45 }[difficulty];
  const glow = night.moon.illuminated * moonShare * (target.kind === 'cluster' ? 0.35 : 0.8) * (1 - 0.5 * clamp((moonSeparation - 20) / 100));
  const score = 100 * time * height ** 0.6 * ease ** 0.8 * framing(target, o.rig) ** 0.7 * (1 - glow) * (target.famous ? 1 : 0.88);

  return { target, path, windows, best, minutes, peak, meridian, moonSeparation, moonUp: moonShare > 0, cover, cloud: o.cloud ? cloudy : null, clearest: cover ? summarise(cover, best.from.t, best.to.t).clearest : null, difficulty, score };
}

export function planNight(targets: Target[], night: Night, horizon: Horizon, o: PlanOptions): Plan[] {
  const eph = ephemeris(night);
  return targets.map((t) => planTarget(t, night, eph, horizon, o)).filter((p): p is Plan => !!p).sort((a, b) => b.score - a.score);
}
