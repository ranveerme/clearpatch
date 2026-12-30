import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { cloudBytes, fileFor, forecastBox, forecastTimes, paintClouds } from '../src/data/cloudmap';
import { readGrib, unpack } from '../src/data/grib';
import { boxAround } from '../src/data/satellite';

const H = 3600e3, run = Date.parse('2026-12-30T12:00Z');

/** Packs numbers the way the standard describes, using the given method for each block, to check the reader against. */
function pack(values: number[], bits: number, block: number, rsi: number, methods: ('raw' | 'pairs' | 'zero' | number)[]): Uint8Array {
  let s = '';
  const max = 2 ** bits - 1, ids = bits > 8 ? 4 : 3, put = (x: number, n: number) => { s += n ? x.toString(2).padStart(n, '0') : ''; }, run = (n: number) => { s += '0'.repeat(n) + '1'; };
  const steps = values.map((x, i) => {
    if (i % (block * rsi) === 0) return x;
    const from = values[i - 1], d = x - from, room = Math.min(from, max - from);
    return Math.abs(d) <= room ? (d >= 0 ? 2 * d : -2 * d - 1) : room + Math.abs(d);
  });
  for (let b = 0; b * block < values.length; b++) {
    const m = methods[b % methods.length], first = b % rsi === 0, d = steps.slice(b * block, (b + 1) * block);
    if (m === 'raw') put(2 ** ids - 1, ids); else if (m === 'zero') put(0, ids + 1); else if (m === 'pairs') { put(0, ids); put(1, 1); } else put(m + 1, ids);
    if (first) put(d[0], bits);
    const rest = first ? d.slice(1) : d;
    if (m === 'raw') rest.forEach((x) => put(x, bits));
    else if (m === 'zero') run(0);
    else if (m === 'pairs') { const p = first ? [0, ...rest] : rest; for (let k = 0; k < p.length; k += 2) { const sum = p[k] + p[k + 1]; run((sum * (sum + 1)) / 2 + p[k + 1]); } }
    else { rest.forEach((x) => run(x >> m)); rest.forEach((x) => put(x & (2 ** m - 1), m)); }
  }
  return Uint8Array.from(s.match(/.{1,8}/g)!, (x) => parseInt(x.padEnd(8, '0'), 2));
}

describe('unpacking the forecast', () => {
  const wave = Array.from({ length: 256 }, (_, i) => Math.round(500 + 480 * Math.sin(i / 9)));
  it('reads every way a block can be stored', () => {
    expect([...unpack(pack(wave, 10, 8, 4, ['raw']), 256, 10, 8, 4, 14)]).toEqual(wave);
    expect([...unpack(pack(wave, 10, 8, 4, [3, 5, 'raw', 0]), 256, 10, 8, 4, 14)]).toEqual(wave);
    const gentle = Array.from({ length: 256 }, (_, i) => 20 + ((i >> 2) % 2));
    expect([...unpack(pack(gentle, 10, 8, 4, ['pairs', 1]), 256, 10, 8, 4, 14)]).toEqual(gentle);
    expect([...unpack(pack(Array(64).fill(7), 10, 8, 4, ['zero']), 64, 10, 8, 4, 14)]).toEqual(Array(64).fill(7));
  });
  it('fills a long clear stretch from a single code', () => {
    // One reference block, then "the rest of this stretch": 0000 0, the first value, and a count of five.
    const bytes = Uint8Array.from('00000' .concat('1111101000', '00001').padEnd(24, '0').match(/.{8}/g)!, (x) => parseInt(x, 2));
    expect([...unpack(bytes, 32, 10, 8, 4, 14)]).toEqual(Array(32).fill(1000));
  });
  it('stops at damaged or unfamiliar data', () => {
    expect(() => unpack(new Uint8Array(4), 256, 10, 8, 4, 14)).toThrow('ended early');
    expect(() => unpack(new Uint8Array(4), 256, 10, 8, 4, 1)).toThrow('options');
    expect(() => readGrib(new Uint8Array(32))).toThrow('not a GRIB2');
  });
});

describe('the cloud map', () => {
  it('asks for the right files, from now to five days ahead', () => {
    const t = forecastTimes(run, Date.parse('2026-12-30T22:40Z'));
    expect(new Date(t[0]).toISOString()).toBe('2026-12-30T21:00:00.000Z');
    expect(t).toHaveLength(41);
    expect(fileFor(run, t[0])).toBe('https://storage.googleapis.com/ecmwf-open-data/20261230/12z/ifs/0p25/oper/20261230120000-9h-oper-fc');
    expect(forecastTimes(run, run + 100 * H).at(-1)).toBe(run + 144 * H);
    expect(forecastTimes(run, run + 999 * H)).toEqual([]);
  });
  it('picks the cloud out of the index', () => {
    expect(cloudBytes('{"param": "2t", "_offset": 0, "_length": 9}\n{"param": "tcc", "_offset": 9, "_length": 11}\n')).toEqual([9, 19]);
    expect(() => cloudBytes('{"param": "2t", "_offset": 0, "_length": 9}')).toThrow();
  });
  it('puts cloud where it belongs', () => {
    // Overcast west of Greenwich, clear to the east. The grid starts at the date line, as theirs does.
    const nx = 360, ny = 181, values = Float32Array.from({ length: nx * ny }, (_, i) => (i % nx < 180 ? 1 : 0));
    const px = paintClouds({ nx, ny, north: 90, west: 180, dLat: 1, dLon: 1, values }, [[40, -20], [60, 20]], 40);
    const at = (x: number, y: number) => px[(y * 40 + x) * 4 + 3];
    expect(at(5, 20)).toBe(235);
    expect(at(35, 20)).toBe(0);
    const north = Float32Array.from({ length: nx * ny }, (_, i) => (i < nx * 40 ? 1 : 0)); // north of 50 degrees
    const p2 = paintClouds({ nx, ny, north: 90, west: 180, dLat: 1, dLon: 1, values: north }, [[40, -20], [60, 20]], 40);
    expect([p2[(2 * 40 + 9) * 4 + 3], p2[(37 * 40 + 9) * 4 + 3]]).toEqual([235, 0]);
  });
  it('holds a whole country, and stays on the map at the edges of the world', () => {
    const [[s, w], [n, e]] = boxAround({ lat: 51.5, lon: 0 }, 1200e3).box;
    expect(s < 49.9 && n > 60.9 && w < -8.2 && e > 1.8).toBe(true); // Scilly to Shetland
    for (const p of [{ lat: -41, lon: 174.8 }, { lat: 78, lon: 15 }, { lat: 64, lon: -165 }]) {
      const b = forecastBox(p);
      expect(Math.max(...b.flat().map(Math.abs))).toBeLessThanOrEqual(180.0001);
      expect(p.lat > b[0][0] && p.lat < b[1][0] && p.lon > b[0][1] && p.lon < b[1][1]).toBe(true);
    }
  });
  it('has borders in a form the map can draw', () => {
    const lines: number[][] = JSON.parse(readFileSync('public/data/borders.json', 'utf8'));
    expect(lines.length).toBeGreaterThan(1000);
    expect(lines.every((l) => l.length >= 4 && l.length % 2 === 0 && l.every((v, i) => Math.abs(v) <= (i % 2 ? 180 : 90)))).toBe(true);
  });
});
