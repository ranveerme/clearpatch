import { expect, it } from 'vitest';
import { affiliate, betterFocal, gearTip, PRODUCTS, SHOP_NOTE, shopLink } from '../src/support';

const rig = { sensorW: 23.5, sensorH: 15.6, focal: 400 };

it('writes affiliate links in either style, and plain links without a scheme', () => {
  const page = 'https://shop.example/a.html';
  expect(affiliate(page, '')).toBe(page);
  expect(affiliate(page, '{url}?ref=me')).toBe('https://shop.example/a.html?ref=me');
  expect(affiliate(page, 'https://net.example/c?id=2&ued={url}')).toBe('https://net.example/c?id=2&ued=https%3A%2F%2Fshop.example%2Fa.html');
  expect(shopLink('tracker')).toContain('rel="sponsored noopener"');
});
it('sends every shop link to the shop named in the note', () => {
  expect(SHOP_NOTE).toContain('Astroshop');
  for (const id of Object.keys(PRODUCTS) as (keyof typeof PRODUCTS)[]) expect(shopLink(id)).toContain('href="https://www.astroshop.eu/');
});
it('only suggests another focal length when yours does not suit the target', () => {
  expect(betterFocal({ maj: 60 }, rig)).toBeNull();
  expect(gearTip({ maj: 60 }, rig)).toBe('');
  expect(betterFocal({ maj: 11 }, rig)).toBeGreaterThan(1500);
  expect(gearTip({ maj: 11 }, rig, false)).toMatch(/looks small.*reflector\.<\/p>$/s);
  expect(gearTip({ maj: 11 }, rig, true)).toMatch(/<b>Ad<\/b> <a href=.*sponsored/s);
  expect(betterFocal({ maj: 300 }, rig)).toBeLessThan(200);
  expect(gearTip({ maj: 300 }, rig)).toMatch(/too big.*star tracker/s);
  expect(betterFocal({ maj: 1 }, rig)).toBe(2000);
});
