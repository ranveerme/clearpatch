import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import * as A from 'astronomy-engine';
import { altAz, computeNight, fromRaDec, skyRotation, toHorizontal, tonight, zoned, zoneOf } from '../src/sky/night';
import { difficultyOf, fieldOfView, planNight, type Target } from '../src/sky/planner';
import { buildSurface, Kind } from '../src/scene/surface';
import { computeHorizon, horizonAt } from '../src/scene/horizon';
import { LocalFrame } from '../src/geo/local';

const site = { lat: 51.4769, lon: -0.0005 };
const targets: Target[] = JSON.parse(readFileSync('public/data/targets.json', 'utf8'));
const rig = { sensorW: 23.5, sensorH: 15.6, focal: 400 };
const options = { minAlt: 20, margin: 2, rig };

describe('time', () => {
  it('handles zones and clock changes', () => {
    expect(zoneOf(site)).toBe('Europe/London');
    expect(zoned('2026-07-01', 12, 'Europe/London').toISOString()).toBe('2026-07-01T11:00:00.000Z');
    expect(zoned('2026-12-28', 12, 'America/New_York').toISOString()).toBe('2026-12-28T17:00:00.000Z');
  });
  it('still calls it last night in the small hours', () => {
    expect(tonight('Europe/London', new Date('2026-12-29T02:00:00Z'))).toBe('2026-12-28');
    expect(tonight('Europe/London', new Date('2026-12-28T15:00:00Z'))).toBe('2026-12-28');
    expect(tonight('Europe/London', new Date('2026-12-28T07:30:00Z'))).toBe('2026-12-28');
  });
});

describe('sky positions', () => {
  it('agrees with an independent route through the astronomy library', () => {
    const o = new A.Observer(site.lat, site.lon, 0), when = new Date('2026-12-28T21:00:00Z');
    const m31 = targets.find((t) => t.id === 'NGC0224')!;
    const mine = altAz(toHorizontal(skyRotation(when, o), fromRaDec(m31.ra, m31.dec)));
    A.DefineStar(A.Body.Star1, m31.ra / 15, m31.dec, 1000);
    const eq = A.Equator(A.Body.Star1, when, o, true, true);
    const ref = A.Horizon(when, o, eq.ra, eq.dec);
    expect(mine.alt).toBeCloseTo(ref.altitude, 1);
    expect(mine.az).toBeCloseTo(ref.azimuth, 1);
  });
  it('keeps the pole star north at about the height of your latitude', () => {
    const o = new A.Observer(site.lat, site.lon, 0);
    const p = altAz(toHorizontal(skyRotation(new Date('2026-12-28T21:00:00Z'), o), fromRaDec(37.95, 89.264)));
    expect(Math.abs(p.alt - site.lat)).toBeLessThan(1);
    expect(Math.min(p.az, 360 - p.az)).toBeLessThan(1.5);
  });
});

describe('night', () => {
  it('has full darkness in a London winter', () => {
    const n = computeNight(site, '2026-12-28');
    expect(n.darkness).toBe('full');
    expect(n.sunset!.toISOString().slice(0, 13)).toBe('2026-12-28T15');
    expect(n.dark!.from.toISOString().slice(0, 13)).toBe('2026-12-28T18');
    expect((n.dark!.to.getTime() - n.dark!.from.getTime()) / 3600e3).toBeGreaterThan(11);
  });
  it('admits there is no full darkness at midsummer', () => {
    const n = computeNight(site, '2026-06-21');
    expect(n.darkness).toBe('partial');
    expect(n.dark).not.toBeNull();
  });
  it('copes with places where the Sun does not rise or set', () => {
    expect(computeNight({ lat: 78.2, lon: 15.6 }, '2026-06-21').dark).toBeNull();
    const winter = computeNight({ lat: 78.2, lon: 15.6 }, '2026-12-21');
    expect(winter.darkness).not.toBe('none');
    expect(winter.dark!.to.getTime()).toBeGreaterThan(winter.dark!.from.getTime());
  });
});

describe('planner', () => {
  const night = computeNight(site, '2026-12-28');
  const open = computeHorizon(buildSurface(site, {}));

  it('offers the winter showpieces and never anything that stays down', () => {
    const ids = planNight(targets, night, open, options).map((p) => p.target.id);
    expect(ids).toEqual(expect.arrayContaining(['NGC0224', 'NGC1976', 'NGC3031']));
    expect(ids).not.toContain('NGC5139'); // Omega Centauri never rises over London
  });
  it('only returns windows that are dark, high enough and clear of the skyline', () => {
    const f = new LocalFrame(site);
    const wall = [[-40, -12], [40, -12], [40, -8], [-40, -8]].map(([x, y]) => f.toLatLon(x, y));
    const h = computeHorizon(buildSurface(site, { osm: { trees: [], shapes: [{ kind: 'building', height: 9, ring: wall }] } }));
    const plans = planNight(targets, night, h, options);
    for (const p of plans) for (const w of p.windows) for (const q of p.path) {
      if (q.t < w.from.t || q.t > w.to.t) continue;
      expect(q.dark).toBe(true);
      expect(q.alt).toBeGreaterThanOrEqual(20);
      expect(q.alt).toBeGreaterThanOrEqual(horizonAt(h, q.az) + 2);
    }
    // A wall across the south hides Orion, which peaks at 33°, but not overhead Andromeda.
    expect(plans.find((p) => p.target.id === 'NGC1976')).toBeUndefined();
    expect(plans.find((p) => p.target.id === 'NGC0224')).toBeDefined();
    const hidden = plans.find((p) => p.endsWith.why === 'blocked');
    expect(hidden?.endsWith.blocker).toBe(Kind.Building);
  });
});

it('computes the camera field of view', () => {
  const f = fieldOfView(rig);
  expect(f.w).toBeCloseTo(3.37, 1);
  expect(f.h).toBeCloseTo(2.23, 1);
});

it('rates difficulty the way imagers would', () => {
  const rate = (id: string) => difficultyOf(targets.find((t) => t.id === id)!);
  expect([rate('NGC1976'), rate('NGC0224'), rate('Mel022'), rate('NGC3034')]).toEqual(['Easy', 'Easy', 'Easy', 'Easy']);
  expect(rate('NGC7000')).toBe('Moderate');
  expect(rate('NGC5457')).not.toBe('Easy');
});
