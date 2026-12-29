import { expect, it } from 'vitest';
import { isBlank, parseTimes, pickTimes, sourceFor } from '../src/data/satellite';

it('uses the newest pictures and skips the ones that are missing', () => {
  const spans = parseTimes('<Domain>2026-12-28/2026-12-28T23:40:00Z/PT10M,2026-12-29T00:00:00Z/2026-12-29T00:10:00Z/PT10M</Domain>');
  const got = pickTimes(spans).map((t) => new Date(t).toISOString().slice(11, 16));
  expect(got.at(-1)).toBe('00:10');
  expect(got).toContain('23:40');
  expect(got).not.toContain('23:50');
  expect(got).toHaveLength(12);
  expect(() => parseTimes('<html>down for maintenance</html>')).toThrow();
});
it('knows which satellite sees you, if any', () => {
  expect(sourceFor({ lat: 51.5, lon: 0 })?.credit).toContain('EUMETSAT');
  expect(sourceFor({ lat: 40.8, lon: -74 })?.image('', 1, '')).toContain('GOES-East');
  expect(sourceFor({ lat: 47.6, lon: -122.3 })?.image('', 1, '')).toContain('GOES-West');
  expect(sourceFor({ lat: -33.9, lon: 151.2 })).toBeNull();
  expect(sourceFor({ lat: 69.6, lon: 18.9 })).toBeNull();
});
it('spots a picture that is blank or half missing', () => {
  const px = (n: number, v: number) => Array.from({ length: n }, () => [v, v, v, 255]).flat();
  expect(isBlank(px(100, 0))).toBe(true);
  expect(isBlank([...px(60, 1), ...px(40, 90)])).toBe(true);
  expect(isBlank(px(100, 14))).toBe(false);
});
