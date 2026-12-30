/**
 * Reads one weather map in GRIB2, the format forecast centres publish in. Only what ECMWF's open data uses:
 * an even grid of latitude and longitude, packed with the lossless scheme in CCSDS 121.0-B (GRIB template 5.42).
 */
export interface Grid { nx: number; ny: number; north: number; west: number; dLat: number; dLon: number; values: Float32Array }

export function readGrib(bytes: Uint8Array): Grid {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (v.getUint32(0) !== 0x47524942 || bytes[7] !== 2) throw new Error('GRIB: not a GRIB2 message');
  // GRIB marks negative numbers with a sign bit, not two's complement.
  const s32 = (o: number) => { const x = v.getUint32(o); return x & 0x80000000 ? -(x & 0x7fffffff) : x; };
  const s16 = (o: number) => { const x = v.getUint16(o); return x & 0x8000 ? -(x & 0x7fff) : x; };
  let grid: Omit<Grid, 'values'> | null = null, pack: { count: number; ref: number; two: number; ten: number; bits: number; flags: number; block: number; rsi: number } | null = null;
  for (let o = 16; o + 5 <= bytes.length && v.getUint32(o) !== 0x37373737; o += v.getUint32(o)) {
    const section = bytes[o + 4];
    if (section === 3) {
      if (v.getUint16(o + 12) !== 0 || bytes[o + 71] !== 0) throw new Error('GRIB: unknown grid');
      grid = { nx: v.getUint32(o + 30), ny: v.getUint32(o + 34), north: s32(o + 46) / 1e6, west: s32(o + 50) / 1e6, dLon: v.getUint32(o + 63) / 1e6, dLat: v.getUint32(o + 67) / 1e6 };
    } else if (section === 5) {
      if (v.getUint16(o + 9) !== 42) throw new Error('GRIB: unknown packing');
      pack = { count: v.getUint32(o + 5), ref: v.getFloat32(o + 11), two: s16(o + 15), ten: s16(o + 17), bits: bytes[o + 19], flags: bytes[o + 21], block: bytes[o + 22], rsi: v.getUint16(o + 23) };
    } else if (section === 6 && bytes[o + 5] !== 255) throw new Error('GRIB: gaps are not supported');
    else if (section === 7) {
      if (!grid || !pack || pack.count !== grid.nx * grid.ny) throw new Error('GRIB: incomplete');
      const raw = unpack(bytes.subarray(o + 5, o + v.getUint32(o)), pack.count, pack.bits, pack.block, pack.rsi, pack.flags);
      const scale = 2 ** pack.two, tens = 10 ** -pack.ten, { ref } = pack;
      return { ...grid, values: Float32Array.from(raw, (x) => (ref + x * scale) * tens) };
    }
  }
  throw new Error('GRIB: no data');
}

/** Undoes the CCSDS 121.0-B coding: short blocks of differences, each stored whichever way was smallest. */
export function unpack(src: Uint8Array, count: number, bits: number, block: number, rsi: number, flags: number): Uint32Array {
  const out = new Uint32Array(count);
  if (!bits) return out;
  if (bits > 24 || flags & 0b110001) throw new Error('GRIB: unknown packing options');
  let pos = 0;
  const end = src.length * 8;
  const read = (n: number) => {
    let x = 0;
    while (n > 0) {
      const left = 8 - (pos & 7), take = Math.min(left, n);
      x = (x << take) | (((src[pos >> 3] ?? 0) >> (left - take)) & ((1 << take) - 1));
      pos += take; n -= take;
    }
    return x;
  };
  /** Counts zeros up to the next one. */
  const run = () => {
    let n = 0;
    for (;;) {
      if (pos >= end) throw new Error('GRIB: ended early');
      const rest = (src[pos >> 3] << (pos & 7)) & 255;
      if (rest) { const z = Math.clz32(rest) - 24; pos += z + 1; return n + z; }
      n += 8 - (pos & 7);
      pos += 8 - (pos & 7);
    }
  };
  const idBits = bits > 16 ? 5 : bits > 8 ? 4 : 3, raw = (1 << idBits) - 1;
  const max = 2 ** bits - 1, top = 2 ** (bits - 1), differences = !!(flags & 8);
  let i = 0, last = 0;
  const put = (d: number) => {
    if (i >= count) return; // the last block is padded
    if (differences) {
      // Even steps go up and odd ones down, until one side runs out of room.
      const room = last & top ? max - last : last, half = (d + 1) >> 1;
      last = half <= room ? (d & 1 ? last - half : last + half) : last & top ? max - d : d;
      out[i++] = last;
    } else out[i++] = d;
  };
  while (i < count) {
    for (let b = 0; b < rsi && i < count;) {
      const id = read(idBits), low = id === 0 ? read(1) : 0;
      let done = 0;
      if (differences && b === 0) { last = read(bits); out[i++] = last; done = 1; }
      if (id === 0 && low === 0) {
        // Whole blocks of no change. A count of five means "the rest of this stretch".
        const n = run() + 1, blocks = n === 5 ? Math.min(rsi - b, 64 - (b % 64)) : n > 5 ? n - 1 : n;
        for (let k = done; k < blocks * block; k++) put(0);
        b += blocks;
        continue;
      }
      if (id === 0) {
        // Two small differences in one code, counted along the diagonals.
        for (let k = done; k < block; k++) {
          const m = run(), row = Math.floor((Math.sqrt(8 * m + 1) - 1) / 2), second = m - (row * (row + 1)) / 2;
          if (k % 2 === 0) { put(row - second); k++; }
          put(second);
        }
      } else if (id === raw) for (let k = done; k < block; k++) put(read(bits));
      else {
        const k = id - 1, highs: number[] = [];
        for (let j = done; j < block; j++) highs.push(run());
        for (const h of highs) put(h * 2 ** k + read(k));
      }
      b++;
    }
  }
  return out;
}
