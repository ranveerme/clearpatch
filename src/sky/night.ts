import * as A from 'astronomy-engine';
import tzlookup from '@photostructure/tz-lookup';
import type { LatLon } from '../geo/local';

export const zoneOf = (p: LatLon): string => tzlookup(p.lat, p.lon);

/** The instant when clocks in `zone` read `hour`:00 on the given yyyy-mm-dd. */
export function zoned(date: string, hour: number, zone: string): Date {
  const want = Date.parse(`${date}T${String(hour).padStart(2, '0')}:00:00Z`);
  let guess = want;
  for (let i = 0; i < 3; i++) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
      timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    }).formatToParts(guess).map((x) => [x.type, x.value]));
    guess += want - Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`);
  }
  return new Date(guess);
}

/** The calendar date an observer would call "tonight": before 6am, still last evening's night. */
export function tonight(zone: string, now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(now.getTime() - 6 * 3600e3);
}

export type Darkness = 'full' | 'partial' | 'twilight' | 'none';

export interface Night {
  date: string;
  zone: string;
  observer: A.Observer;
  sunset: Date | null;
  sunrise: Date | null;
  /** Start and end of the time range drawn on screen. */
  start: Date;
  end: Date;
  /** The darkest stretch on offer, and how dark it is. */
  dark: { from: Date; to: Date } | null;
  darkness: Darkness;
  moon: { illuminated: number; waxing: boolean };
}

export function computeNight(site: LatLon, date: string, zone = zoneOf(site)): Night {
  const observer = new A.Observer(site.lat, site.lon, 0);
  const noon = zoned(date, 12, zone);
  const time = (x: A.AstroTime | null) => x?.date ?? null;
  const sunset = time(A.SearchRiseSet(A.Body.Sun, observer, -1, noon, 1));
  const sunrise = time(A.SearchRiseSet(A.Body.Sun, observer, +1, sunset ?? noon, 1));
  const middle = A.SearchHourAngle(A.Body.Sun, observer, 12, noon).time.date;

  const sunAlt = (d: Date) => altitudeOf(A.Body.Sun, d, observer);
  let dark: Night['dark'] = null;
  let darkness: Darkness = 'none';
  for (const [limit, label] of [[-18, 'full'], [-12, 'partial'], [-6, 'twilight']] as const) {
    if (sunAlt(middle) >= limit) continue;
    const from = time(A.SearchAltitude(A.Body.Sun, observer, -1, noon, 1, limit));
    const to = time(A.SearchAltitude(A.Body.Sun, observer, +1, middle, 1, limit));
    // In polar night the Sun never crosses the line, so the whole day is dark.
    dark = {
      from: from && from < middle ? from : noon,
      to: to ?? new Date(noon.getTime() + 24 * 3600e3),
    };
    darkness = label;
    break;
  }

  const start = sunset ?? new Date(middle.getTime() - 6 * 3600e3);
  const end = sunrise ?? new Date(middle.getTime() + 6 * 3600e3);
  return {
    date, zone, observer, sunset, sunrise, start, end, dark, darkness,
    moon: {
      illuminated: A.Illumination(A.Body.Moon, middle).phase_fraction,
      waxing: A.MoonPhase(middle) < 180,
    },
  };
}

export function altitudeOf(body: A.Body, date: Date, observer: A.Observer): number {
  const eq = A.Equator(body, date, observer, true, true);
  return A.Horizon(date, observer, eq.ra, eq.dec).altitude;
}

/** Sun and Moon heights through the night, for drawing it. */
export function skyTrack(n: Night, steps = 72): { t: number; sun: number; moon: number }[] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = +n.start + ((+n.end - +n.start) * i) / steps, d = new Date(t);
    return { t, sun: altitudeOf(A.Body.Sun, d, n.observer), moon: altitudeOf(A.Body.Moon, d, n.observer) };
  });
}

export type Vec = [number, number, number];
const RAD = Math.PI / 180;

export const fromRaDec = (ra: number, dec: number): Vec =>
  [Math.cos(dec * RAD) * Math.cos(ra * RAD), Math.cos(dec * RAD) * Math.sin(ra * RAD), Math.sin(dec * RAD)];

/** Rotates a J2000 direction to [north, west, up]. */
export function toHorizontal(rot: number[][], v: Vec): Vec {
  return [
    rot[0][0] * v[0] + rot[1][0] * v[1] + rot[2][0] * v[2],
    rot[0][1] * v[0] + rot[1][1] * v[1] + rot[2][1] * v[2],
    rot[0][2] * v[0] + rot[1][2] * v[1] + rot[2][2] * v[2],
  ];
}

export const skyRotation = (date: Date, observer: A.Observer) => A.Rotation_EQJ_HOR(A.MakeTime(date), observer).rot;

export function altAz(v: Vec): { alt: number; az: number } {
  return { alt: Math.asin(Math.max(-1, Math.min(1, v[2]))) / RAD, az: (Math.atan2(-v[1], v[0]) / RAD + 360) % 360 };
}

/** Moon or planet direction in J2000 axes, as seen from this spot. */
export function bodyDirection(body: A.Body, date: Date, observer: A.Observer): Vec {
  const eq = A.Equator(body, date, observer, false, true);
  return fromRaDec(eq.ra * 15, eq.dec);
}
