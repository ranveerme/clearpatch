/** The skyline seen from the tripod: how high the sky is blocked in every direction. */
import { Kind, RADIUS, SIZE, inside, type Surface } from './surface';

export const BINS = 720;
export const TELESCOPE_HEIGHT = 1.3;
/** Anything this close is you and your tripod, or scan noise. */
const NEAR = 1.5;

export interface Horizon { alt: Float32Array; kind: Uint8Array; distance: Float32Array }

export function computeHorizon(s: Surface, hills?: Float32Array | null, eyeHeight = TELESCOPE_HEIGHT): Horizon {
  const alt = new Float32Array(BINS), kind = new Uint8Array(BINS), distance = new Float32Array(BINS);
  const raysPerBin = 4;
  for (let b = 0; b < BINS; b++) {
    if (hills && hills[b] > 0) { alt[b] = hills[b]; kind[b] = Kind.Hill; }
    for (let r = 0; r < raysPerBin; r++) {
      const az = ((b + (r + 0.5) / raysPerBin) / BINS) * 2 * Math.PI;
      const sx = Math.sin(az), sy = Math.cos(az);
      for (let d = NEAR; d < RADIUS * 1.42; d += 0.5) {
        const x = sx * d, y = sy * d;
        if (!inside(x, y)) break;
        const i = (Math.round(y) + RADIUS) * SIZE + Math.round(x) + RADIUS;
        const a = (Math.atan2(s.ground[i] + s.height[i] - eyeHeight, d) * 180) / Math.PI;
        if (a > alt[b]) { alt[b] = a; kind[b] = s.kind[i] || Kind.Hill; distance[b] = d; }
      }
    }
  }
  return { alt, kind, distance };
}

const bin = (az: number) => Math.floor(((((az % 360) + 360) % 360) / 360) * BINS) % BINS;
export const horizonAt = (h: Horizon, az: number) => h.alt[bin(az)];
export const blockerAt = (h: Horizon, az: number) => h.kind[bin(az)] as Kind;

/** Share of the usable sky (above minAlt) that is open, 0 to 1. */
export function openSky(h: Horizon, minAlt = 20): number {
  const cap = 1 - Math.sin((minAlt * Math.PI) / 180);
  let sum = 0;
  for (const a of h.alt) sum += 1 - Math.sin((Math.max(a, minAlt) * Math.PI) / 180);
  return sum / (h.alt.length * cap);
}

/** N.I.N.A.-style horizon file: "azimuth altitude" per line. Other planetarium apps read it too. */
export const toHorizonFile = (h: Horizon) =>
  Array.from({ length: 360 }, (_, az) => `${az} ${Math.max(h.alt[az * 2], h.alt[az * 2 + 1]).toFixed(1)}`).join('\n') + '\n';
