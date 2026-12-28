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

export interface Step { time: string; title: string; note: string; clear: boolean }

/** The session as a short sequence. `clear` says whether you can shoot between this step and the next. */
export function steps(p: Plan, zone: string): Step[] {
  const at = (t: number) => clock(t, zone);
  const up = (a: number) => (a >= 75 ? 'almost overhead' : `${Math.round(a)}° up`);
  const Where = (x: { az: number; alt: number }) => `Face ${direction(x.az)}, ${up(x.alt)}`;
  const out: Step[] = [];
  p.windows.forEach((w, i) => {
    out.push({ time: at(w.from.t), title: i ? 'Back in view' : 'Start', note: Where(w.from), clear: true });
    if (p.meridian && w === p.best) out.push({ time: at(p.meridian.t), title: 'Highest', note: Where(p.meridian), clear: true });
    const end = w.end;
    out.push({
      time: at(w.to.t), clear: false,
      title: end.why === 'dawn' ? 'Sky brightens' : end.why === 'low' ? 'Too low' : `Behind ${blockerName(end.blocker)}`,
      note: `In the ${direction(w.to.az)}, ${up(w.to.alt)}`,
    });
  });
  return out;
}

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/**
 * A real survey picture of this patch of sky, at the size your camera would frame.
 * unWISE may be used on sites that earn money. The better-known Digitized Sky Survey may not.
 */
export function surveyImage(ra: number, dec: number, fovW: number, fovH: number, width: number): string {
  const q = new URLSearchParams({
    hips: 'CDS/P/unWISE/color-W2-W1W2-W1', projection: 'TAN', format: 'jpg', ra: String(ra), dec: String(dec),
    fov: Math.max(fovW, fovH).toFixed(4), width: String(width), height: String(Math.round((width * fovH) / fovW)),
  });
  return `https://alasky.cds.unistra.fr/hips-image-services/hips2fits?${q}`;
}
