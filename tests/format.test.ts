import { expect, it } from 'vitest';
import { direction, duration, steps } from '../src/ui/format';
import { moonIcon, skyColor, skyDome } from '../src/ui/graphics';
import { parseCoordinates, tidy } from '../src/data/geocode';
import { computeNight, skyTrack } from '../src/sky/night';
import { Kind } from '../src/scene/surface';
import type { Plan, Point, Window } from '../src/sky/planner';

const pt = (iso: string, alt: number, az: number): Point => ({ t: Date.parse(iso), alt, az, clear: true, dark: true });

it('lays out the whole session, including when the target reappears', () => {
  const best: Window = { from: pt('2026-12-28T18:05Z', 77, 170), to: pt('2026-12-28T22:40Z', 48, 280), end: { why: 'blocked', blocker: Kind.Building } };
  const later: Window = { from: pt('2026-12-28T23:30Z', 40, 288), to: pt('2026-12-29T02:00Z', 20, 312), end: { why: 'low' } };
  const meridian = pt('2026-12-28T18:20Z', 77, 180);
  const got = steps({ best, windows: [best, later], meridian } as unknown as Plan, 'Europe/London');
  expect(got.map((s) => `${s.time} ${s.title}`)).toEqual(['18:05 Start', '18:20 Highest', '22:40 Behind a building', '23:30 Back in view', '02:00 Too low']);
  expect(got.map((s) => s.clear)).toEqual([true, true, false, true, false]);
  expect(got[0].note).toBe('Face south, almost overhead');
  expect(got[4].note).toBe('In the north-west, 20° up');
});
it('formats lengths and directions', () => {
  expect([duration(45), duration(120), duration(275)]).toEqual(['45m', '2h', '4h 35m']);
  expect([direction(350), direction(135)]).toEqual(['north', 'south-east']);
});
it('draws darker sky as the Sun sinks', () => {
  const light = (alt: number) => skyColor(alt).match(/\d+/g)!.reduce((s, n) => s + +n, 0);
  const levels = [5, 0, -6, -12, -16, -30].map(light);
  expect([...levels].sort((a, b) => b - a)).toEqual(levels);
  const n = computeNight({ lat: 51.48, lon: 0 }, '2026-12-28');
  const track = skyTrack(n);
  expect(track[0].t).toBe(+n.start);
  expect(track.at(-1)!.t).toBe(+n.end);
  expect(Math.min(...track.map((p) => p.sun))).toBeLessThan(-50);
  expect(n.moon.waxing).toBe(false); // full Moon was on 24 December
  expect(moonIcon(0.69, false)).toContain('A9 9 0 0 0 10 19');
});
it('reads coordinates and tidies addresses', () => {
  expect(parseCoordinates('51.4769, -0.0005')).toEqual({ lat: 51.4769, lon: -0.0005 });
  expect(parseCoordinates('48 Doughty Street')).toBeNull();
  expect(parseCoordinates('95, 10')).toBeNull();
  expect(tidy('48 Doughty Street, London, England, WC1N 2LS, GBR')).toBe('48 Doughty Street, London, England, WC1N 2LS');
});
it('colours the sky circle by what is in the way', () => {
  const alt = new Float32Array(720), kind = new Uint8Array(720), distance = new Float32Array(720);
  expect(skyDome({ alt, kind, distance })).not.toContain('<path');
  alt.fill(30, 0, 180); kind.fill(Kind.Tree, 0, 180);
  alt.fill(45, 180, 360); kind.fill(Kind.Building, 180, 360);
  const svg = skyDome({ alt, kind, distance });
  expect(svg).toContain('class="tree"');
  expect(svg).toContain('class="building"');
  expect(svg).not.toContain('class="hill"');
  // 45 degrees up is half way in from the rim, due east at the start of the building.
  expect(svg).toMatch(/class="building" d="M90\.0 50\.0/);
});
