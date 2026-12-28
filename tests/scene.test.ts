import { describe, expect, it } from 'vitest';
import { buildSurface, Kind } from '../src/scene/surface';
import { blockerAt, computeHorizon, horizonAt, openSky, toHorizonFile } from '../src/scene/horizon';
import { buildingHeight, parseOverpass } from '../src/data/osm';
import { LocalFrame } from '../src/geo/local';

const site = { lat: 51.4769, lon: -0.0005 };
const frame = new LocalFrame(site);
const at = (x: number, y: number) => frame.toLatLon(x, y);
const box = (x0: number, y0: number, x1: number, y1: number) => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1), at(x0, y0)];

describe('skyline', () => {
  it('is open with nothing around', () => {
    const h = computeHorizon(buildSurface(site, {}));
    expect(Math.max(...h.alt)).toBe(0);
    expect(openSky(h)).toBeCloseTo(1, 5);
  });
  it('puts a house to the south at the right angle, and only there', () => {
    const s = buildSurface(site, { osm: { trees: [], shapes: [{ kind: 'building', height: 9, ring: box(-6, -20, 6, -10) }] } });
    const h = computeHorizon(s);
    // The near wall is 10 m away and rises 9 - 1.3 = 7.7 m above the telescope (37.6°).
    // Walls snap to the 1 m grid, so accept the angle for a wall up to 1 m nearer or farther.
    const angle = (d: number) => (Math.atan2(7.7, d) * 180) / Math.PI;
    expect(horizonAt(h, 180)).toBeGreaterThan(angle(11) - 0.01);
    expect(horizonAt(h, 180)).toBeLessThan(angle(9));
    expect(blockerAt(h, 180)).toBe(Kind.Building);
    expect(horizonAt(h, 0)).toBe(0);
    expect(horizonAt(h, 90)).toBe(0);
  });
  it('uses scanned heights above sloping ground', () => {
    const ground = (p: { lat: number; lon: number }) => 50 + frame.toLocal(p).x * 0.1;
    const surface = (p: { lat: number; lon: number }) => ground(p) + (Math.hypot(frame.toLocal(p).x - 20, frame.toLocal(p).y) < 3 ? 10 : 0);
    const s = buildSurface(site, { ground, surface });
    const h = computeHorizon(s);
    const expected = (Math.atan2(10 + 1.75 - 1.3, 17.5) * 180) / Math.PI;
    expect(Math.abs(horizonAt(h, 90) - expected)).toBeLessThan(1);
    expect(blockerAt(h, 90)).toBe(Kind.Tree);
  });
  it('applies the user\'s own changes', () => {
    const tree = { id: 'a', type: 'tree' as const, radius: 3, height: 12, ...at(15, 0) };
    expect(horizonAt(computeHorizon(buildSurface(site, {}, [tree])), 90)).toBeGreaterThan(30);
    const cleared = buildSurface(site, {}, [tree, { ...tree, id: 'b', type: 'clear', radius: 5 }]);
    expect(horizonAt(computeHorizon(cleared), 90)).toBe(0);
  });
  it('exports one line per degree', () => {
    const lines = toHorizonFile(computeHorizon(buildSurface(site, {}))).trim().split('\n');
    expect(lines).toHaveLength(360);
    expect(lines[90]).toBe('90 0.0');
  });
});

it('reads map heights, guessing when they are missing', () => {
  expect(buildingHeight({ building: 'yes', height: '11.5 m' })).toBe(11.5);
  expect(buildingHeight({ building: 'yes', height: '20 ft' })).toBeCloseTo(6.096);
  expect(buildingHeight({ building: 'house', 'building:levels': '2' })).toBeCloseTo(7.35);
  expect(buildingHeight({ building: 'garage' })).toBe(3);
  const d = parseOverpass([{ type: 'node', lat: 1, lon: 2, tags: { natural: 'tree', height: '15' } }]);
  expect(d.trees[0]).toMatchObject({ height: 15, radius: 4.5 });
});
