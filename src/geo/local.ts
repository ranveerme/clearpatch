/** A small flat map centred on the tripod: x is metres east, y is metres north. */
export interface LatLon { lat: number; lon: number }

const A = 6378137;
const E2 = 0.00669437999014;
const RAD = Math.PI / 180;

function metresPerDegree(lat: number) {
  const s = Math.sin(lat * RAD);
  const w = Math.sqrt(1 - E2 * s * s);
  return {
    lat: (RAD * A * (1 - E2)) / (w * w * w),
    lon: (RAD * A * Math.cos(lat * RAD)) / w,
  };
}

export class LocalFrame {
  private readonly m: { lat: number; lon: number };
  constructor(readonly origin: LatLon) {
    this.m = metresPerDegree(origin.lat);
  }
  toLocal(p: LatLon): { x: number; y: number } {
    return { x: (p.lon - this.origin.lon) * this.m.lon, y: (p.lat - this.origin.lat) * this.m.lat };
  }
  toLatLon(x: number, y: number): LatLon {
    return { lat: this.origin.lat + y / this.m.lat, lon: this.origin.lon + x / this.m.lon };
  }
}

const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export const compass = (az: number) => COMPASS[Math.round((((az % 360) + 360) % 360) / 22.5) % 16];
