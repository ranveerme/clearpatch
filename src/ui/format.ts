import { compass } from '../geo/local';
import { Kind } from '../scene/surface';
import type { Plan } from '../sky/planner';

export const clock = (t: number | Date, zone: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(t);

export const duration = (min: number) => {
  const h = Math.floor(min / 60), m = min % 60;
  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
};

const WORDS: Record<string, string> = { N: 'north', E: 'east', S: 'south', W: 'west' };
/** 45 becomes "north-east". */
export function direction(az: number): string {
  const c = compass(Math.round(az / 45) * 45);
  return c.length === 2 ? `${WORDS[c[0]]}-${WORDS[c[1]]}` : WORDS[c];
}

export const blockerName = (k?: number) => (k === Kind.Tree ? 'trees' : k === Kind.Building ? 'a building' : 'the horizon');

export function story(p: Plan, zone: string): string {
  const { from, to } = p.best;
  const at = (t: number) => clock(t, zone);
  const high = (a: number) => `${Math.round(a)}° up${a >= 75 ? ' (almost overhead)' : ''}`;
  let s = `Start at ${at(from.t)}, facing ${direction(from.az)}, ${high(from.alt)}. `;
  if (p.meridian) s += `It is highest at ${at(p.peak.t)}, ${Math.round(p.peak.alt)}° up in the ${direction(p.peak.az)}. `;
  const end = p.endsWith;
  s += end.why === 'dawn' ? `You can keep going until the sky brightens at ${at(to.t)}.`
    : end.why === 'low' ? `By ${at(to.t)} it is too low in the ${direction(to.az)}.`
    : `At ${at(to.t)} it goes behind ${blockerName(end.blocker)} in the ${direction(to.az)}.`;
  const others = p.windows.filter((w) => w !== p.best).map((w) => `${at(w.from.t)} to ${at(w.to.t)}`);
  if (others.length) s += ` It is also clear from ${others.join(' and ')}.`;
  return s;
}

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** A real survey photograph of this patch of sky, at the size your camera would frame. */
export function surveyImage(ra: number, dec: number, fovW: number, fovH: number, width: number): string {
  const q = new URLSearchParams({
    hips: 'CDS/P/DSS2/color', projection: 'TAN', format: 'jpg', ra: String(ra), dec: String(dec),
    fov: Math.max(fovW, fovH).toFixed(4), width: String(width), height: String(Math.round((width * fovH) / fovW)),
  });
  return `https://alasky.cds.unistra.fr/hips-image-services/hips2fits?${q}`;
}
