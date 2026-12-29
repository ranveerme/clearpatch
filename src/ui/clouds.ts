/**
 * Cloud for the sky views. The forecast says how much cloud there is in each direction, but not where each
 * cloud will be, so the amounts are real and the exact shapes are made up. For real shapes, see data/satellite.ts.
 */
export const N = 256;
const RAD = Math.PI / 180;
let field: Uint8Array | null = null;

/** Repeating soft noise, evened out so that exactly x% of it lies above the (100 - x)% mark. */
export function cloudField(): Uint8Array {
  if (field) return field;
  let seed = 11;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const v = new Float32Array(N * N);
  for (let cells = 4, amp = 1; cells <= 64; cells *= 2, amp *= 0.52) {
    const grid = Float32Array.from({ length: cells * cells }, rand);
    const at = (x: number, y: number) => grid[(y % cells) * cells + (x % cells)];
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const gx = (x * cells) / N, gy = (y * cells) / N, x0 = Math.floor(gx), y0 = Math.floor(gy);
      const s = (k: number) => k * k * (3 - 2 * k), fx = s(gx - x0), fy = s(gy - y0);
      const top = at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx, low = at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx;
      v[y * N + x] += amp * (top * (1 - fy) + low * fy);
    }
  }
  const order = Uint32Array.from(v, (_, i) => i).sort((a, b) => v[a] - v[b]);
  field = new Uint8Array(N * N);
  order.forEach((i, rank) => { field![i] = (rank * 255) / (N * N - 1); });
  return field;
}

/** The noise levels where cloud starts and where it is solid. Edges sharpen near 0 and 1, which keeps the amount exact. */
export function edges(cover: number): [number, number] {
  if (cover > 0.99) return [-2, -1];
  if (cover < 0.01) return [2, 3];
  const soft = Math.max(0.001, Math.min(0.12, cover, 1 - cover));
  return [1 - cover - soft, 1 - cover + soft];
}
export const density = (v: number, cover: number) => {
  const [a, b] = edges(cover), k = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return k * k * (3 - 2 * k);
};

/** Where a line of sight meets a flat layer of cloud, as a place in the repeating noise. Matches the garden view's shader. */
export function noiseAt(az: number, alt: number): number {
  const up = Math.sin(alt * RAD), out = Math.cos(alt * RAD), k = 0.3 / (up + 0.16), f = cloudField();
  const wrap = (v: number) => Math.floor((v - Math.floor(v)) * N);
  return f[wrap(-out * Math.cos(az * RAD) * k) * N + wrap(out * Math.sin(az * RAD) * k)] / 255;
}

export const CLOUD_ICON = '<svg class="cloud" viewBox="0 0 20 14" aria-hidden="true"><path d="M5 13a4 4 0 0 1-.6-7.95A5.5 5.5 0 0 1 15 5.6 3.75 3.75 0 0 1 15.2 13z"/></svg>';
