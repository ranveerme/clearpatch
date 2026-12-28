import { expect, it } from 'vitest';
import { direction, duration, story } from '../src/ui/format';
import { Kind } from '../src/scene/surface';
import type { Plan, Point } from '../src/sky/planner';

const pt = (iso: string, alt: number, az: number): Point => ({ t: Date.parse(iso), alt, az, clear: true, dark: true });

it('tells the whole story, including when the target reappears', () => {
  const best = { from: pt('2026-12-28T18:05Z', 77, 170), to: pt('2026-12-28T22:40Z', 48, 280) };
  const later = { from: pt('2026-12-28T23:30Z', 40, 288), to: pt('2026-12-29T02:00Z', 20, 312) };
  const plan = { best, windows: [best, later], meridian: null, peak: best.from, endsWith: { why: 'blocked', blocker: Kind.Building } } as unknown as Plan;
  expect(story(plan, 'Europe/London')).toBe(
    'Start at 18:05, facing south, 77° up (almost overhead). At 22:40 it goes behind a building in the west. It is also clear from 23:30 to 02:00.');
});
it('formats lengths and directions', () => {
  expect([duration(45), duration(120), duration(275)]).toEqual(['45m', '2h', '4h 35m']);
  expect([direction(350), direction(135)]).toEqual(['north', 'south-east']);
});
