import { describe, expect, it } from 'vitest';
import { LocalFrame, compass } from '../src/geo/local';
import { projectOsgb36, wgs84ToBng } from '../src/geo/osgb';
import { quadkey } from '../src/data/canopy';

describe('British National Grid', () => {
  it('matches the worked example in the Ordnance Survey guide', () => {
    const { e, n } = projectOsgb36(52 + 39 / 60 + 27.2531 / 3600, 1 + 43 / 60 + 4.5177 / 3600);
    expect(e).toBeCloseTo(651409.903, 2);
    expect(n).toBeCloseTo(313177.27, 2);
  });
  it('lands within a metre using the condensed OSTN15 grid', () => {
    const p = wgs84ToBng({ lat: 52.658007833, lon: 1.716073973 })!;
    expect(Math.hypot(p.e - 651409.804, p.n - 313177.45)).toBeLessThan(1);
  });
  it('is null outside Great Britain', () => expect(wgs84ToBng({ lat: 40.7, lon: -74 })).toBeNull());
});

it('round-trips local metres', () => {
  const f = new LocalFrame({ lat: 51.4769, lon: -0.0005 });
  const q = f.toLocal(f.toLatLon(120, -80));
  expect(q.x).toBeCloseTo(120, 6);
  expect(q.y).toBeCloseTo(-80, 6);
});
it('names directions', () => expect([0, 90, 200, 359].map(compass)).toEqual(['N', 'E', 'SSW', 'N']));
it('finds the tree-height file for a spot', () => expect(quadkey({ lat: 51.4769, lon: -0.0005 }, 10)).toMatch(/^031313131\d$/));
