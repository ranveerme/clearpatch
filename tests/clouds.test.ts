import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { coverAt, nightCover, parseForecast, summarise } from '../src/data/weather';
import { cloudField, density } from '../src/ui/clouds';
import { cloudWords } from '../src/ui/graphics';
import { computeNight } from '../src/sky/night';
import { planNight, type Target } from '../src/sky/planner';

const H = 3600e3;
const targets: Target[] = JSON.parse(readFileSync('public/data/targets.json', 'utf8'));
const night = computeNight({ lat: 51.4769, lon: -0.0005 }, '2026-12-28');
const open = { alt: new Float32Array(720), kind: new Uint8Array(720), distance: new Float32Array(720) };
const plan = (cloud?: (t: number) => number) => planNight(targets, night, open, { minAlt: 20, margin: 2, rig: { sensorW: 23.5, sensorH: 15.6, focal: 400 }, cloud });
const midnight = Date.parse('2026-12-29T00:00Z');

describe('forecast', () => {
  const c = { t: [0, H, 2 * H, 3 * H], cover: [0, 0.5, 1, null] };
  it('blends between hours and admits where it ends', () => {
    expect(coverAt(c, H / 2)).toBeCloseTo(0.25);
    expect(coverAt(c, -1)).toBeNull();
    expect(coverAt(c, 2.5 * H)).toBeNull();
    expect(coverAt(c, 9 * H)).toBeNull();
  });
  it('reads the weather service reply, including where its steps get longer', () => {
    const at = (time: string, cloud_area_fraction?: number) => ({ time, data: { instant: { details: { cloud_area_fraction } } } });
    const f = parseForecast({ properties: { timeseries: [at('2026-12-28T23:00:00Z', 50), at('2026-12-29T00:00:00Z', 0), at('2026-12-29T06:00:00Z', 60), at('2026-12-29T12:00:00Z')] } });
    expect(f.cover).toEqual([0.5, 0, 0.6, null]);
    expect(coverAt(f, Date.parse('2026-12-29T03:00:00Z'))).toBeCloseTo(0.3);
  });
  it('fills in the start of a night that is already under way, but not a night that has gone', () => {
    const later = { t: [5 * H, 6 * H, 7 * H], cover: [0.4, 0.6, 0.8] };
    const n = nightCover(later, 0, 6.5 * H)!;
    expect(n(H)).toBeCloseTo(0.4);
    expect(n(6 * H)).toBeCloseTo(0.6);
    expect(nightCover(later, 0, 4 * H)).toBeNull();
    expect(nightCover({ t: [], cover: [] }, 0, H)).toBeNull();
  });
  it('is only used when it covers the whole night', () => {
    expect(nightCover(c, 0, 1.9 * H)!(H)).toBe(0.5);
    expect(nightCover(c, 0, 2.5 * H)).toBeNull();
    expect(nightCover(null, 0, H)).toBeNull();
  });
  it('finds the longest clear spell', () => {
    const s = summarise((t) => (t < 4 * H ? 0.9 : 0.1), 0, 10 * H);
    expect(s.clearest).toEqual({ from: 4 * H, to: 10 * H });
    expect(summarise(() => 1, 0, 10 * H)).toEqual({ average: 1, clearest: null });
    expect(cloudWords(night, () => 0)).toBe('0% cloud on average, mostly clear all night');
    expect(cloudWords(night, () => 1)).toBe('100% cloud on average, overcast most of the night');
  });
});

describe('ranking', () => {
  it('changes nothing under a clear forecast', () => {
    expect(plan(() => 0).map((p) => p.target.id)).toEqual(plan().map((p) => p.target.id));
    expect(plan()[0].cloud).toBeNull();
  });
  it('favours targets that are up while the sky is clear', () => {
    const rank = (list: ReturnType<typeof plan>, id: string) => list.findIndex((p) => p.target.id === id);
    const clear = plan(), late = plan((t) => (t < midnight ? 1 : 0));
    // Andromeda sets after midnight, so an overcast evening should cost it its place.
    expect(rank(clear, 'NGC0224')).toBeLessThan(10);
    expect(rank(late, 'NGC0224')).toBeGreaterThan(rank(clear, 'NGC0224'));
    expect(late[0].cloud).toBeLessThan(0.5);
    const m31 = late.find((p) => p.target.id === 'NGC0224')!;
    expect(Math.abs(m31.clearest!.from - midnight)).toBeLessThan(15 * 60e3);
  });
  it('still gives a sensible order when it is overcast', () => {
    const all = plan(() => 1);
    expect(all.length).toBe(plan().length);
    expect(all[0].score).toBeGreaterThan(0);
    expect(new Set(all.slice(0, 20).map((p) => p.score)).size).toBeGreaterThan(15);
  });
});

it('draws as much cloud as the forecast says', () => {
  const f = cloudField();
  for (const cover of [0, 0.25, 0.5, 0.75, 1]) {
    const drawn = f.reduce((s, v) => s + density(v / 255, cover), 0) / f.length;
    expect(Math.abs(drawn - cover)).toBeLessThan(0.01);
  }
});
