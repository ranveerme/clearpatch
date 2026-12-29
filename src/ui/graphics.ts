/** Small pictures for the side panel: the night, the Moon, and the patch of sky you can see. */
import { BINS, type Horizon } from '../scene/horizon';
import { Kind } from '../scene/surface';
import { skyTrack, type Night } from '../sky/night';
import { bestSide, summarise, type Cover } from '../data/weather';
import { CLOUD_ICON } from './clouds';
import { clock, duration, direction } from './format';

/** Sky colour by how far the Sun is below the horizon. */
const SKY: [number, number[]][] = [[2, [214, 150, 92]], [-4, [128, 106, 104]], [-9, [58, 82, 104]], [-14, [27, 44, 60]], [-18, [5, 9, 13]]];

export function skyColor(sunAlt: number): string {
  if (sunAlt >= SKY[0][0]) return `rgb(${SKY[0][1]})`;
  for (let i = 1; i < SKY.length; i++) {
    const [a, from] = SKY[i - 1], [b, to] = SKY[i];
    if (sunAlt >= b) { const k = (a - sunAlt) / (a - b); return `rgb(${from.map((c, j) => Math.round(c + (to[j] - c) * k))})`; }
  }
  return `rgb(${SKY[SKY.length - 1][1]})`;
}

export const nightPercent = (n: Night, t: number) => (100 * (t - +n.start)) / (+n.end - +n.start);

export const nightGradient = (n: Night) =>
  `linear-gradient(90deg,${skyTrack(n).map((p) => `${skyColor(p.sun)} ${nightPercent(n, p.t).toFixed(1)}%`).join(',')})`;

export function moonIcon(lit: number, waxing: boolean): string {
  // The lit half on one side, plus or minus an ellipse for the curved edge.
  const side = waxing ? 1 : 0, curve = lit < 0.5 ? 1 - side : side;
  return `<svg class="moon" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="9"/><path d="M10 1A9 9 0 0 ${side} 10 19A${(9 * Math.abs(1 - 2 * lit)).toFixed(2)} 9 0 0 ${curve} 10 1"/></svg>`;
}

/** Cloud hangs from the top of the strip: the further down it reaches, the more of the sky it covers. */
function cloudShape(n: Night, cover: Cover): string {
  const pts = Array.from({ length: 49 }, (_, i) => `${((i * 100) / 48).toFixed(1)},${(100 * cover(+n.start + ((+n.end - +n.start) * i) / 48)).toFixed(1)}`);
  return `<svg class="cover" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polygon points="0,0 ${pts.join(' ')} 100,0"/></svg>`;
}

/** The night's cloud in a few words. */
export function cloudWords(n: Night, cover: Cover): string {
  const from = Math.max(+n.start, +(n.dark?.from ?? n.start)), to = Math.min(+n.end, +(n.dark?.to ?? n.end));
  const { average, clearest } = summarise(cover, from, to);
  const tail = clearest
    ? (clearest.from === from && clearest.to === to ? 'mostly clear all night' : `clearest ${clock(clearest.from, n.zone)} to ${clock(clearest.to, n.zone)}`)
    : average > 0.8 ? 'overcast most of the night' : 'no long clear spell';
  const side = bestSide(cover, from, to);
  const where = side ? `. Clearest to the ${direction(side.clear)}, cloudiest to the ${direction(side.cloudy)}` : '';
  return `${Math.round(average * 100)}% cloud on average, ${tail}${where}`;
}

/** `note` explains why there is no cloud to show. */
export function nightPicture(n: Night, cover: Cover | null = null, note = ''): string {
  const at = (t: number | Date) => clock(t, n.zone);
  const x = (t: number | Date) => Math.min(100, Math.max(0, nightPercent(n, +t)));
  const track = skyTrack(n);

  let sky = '', headline = 'No darkness tonight', between = '';
  if (n.dark) {
    const from = Math.max(+n.start, +n.dark.from), to = Math.min(+n.end, +n.dark.to);
    const length = duration(Math.round((to - from) / 60e3));
    headline = n.darkness === 'full' ? `${length} of full darkness` : `${length} of near darkness`;
    between = `<b>${at(from)} to ${at(to)}</b>`;
    // Fixed specks, so the dark stretch reads as night sky at a glance.
    const stars = [[8, 30], [19, 68], [31, 22], [43, 55], [56, 28], [67, 72], [79, 36], [91, 60]].map(([l, t]) => `<i style="left:${l}%;top:${t}%"></i>`).join('');
    sky = `<span class="dark" style="left:${x(from)}%;width:${x(to) - x(from)}%">${stars}</span>`;
  }

  const runs: [number, number][] = [];
  track.forEach((p, i) => {
    if (p.moon <= 0) return;
    if (i && track[i - 1].moon > 0) runs[runs.length - 1][1] = p.t; else runs.push([p.t, p.t]);
  });
  const lit = Math.round(n.moon.illuminated * 100);
  const lane = runs.map(([a, b]) => `<span style="left:${x(a)}%;width:${x(b) - x(a)}%"></span>`).join('');
  const when = !runs.length ? 'down all night'
    : runs.length === 1 && x(runs[0][0]) < 1 && x(runs[0][1]) > 99 ? 'up all night'
    : `up ${runs.map(([a, b]) => (x(a) < 1 ? `until ${at(b)}` : x(b) > 99 ? `from ${at(a)}` : `${at(a)} to ${at(b)}`)).join(' and ')}`;

  return `<p class="headline">${headline}</p>
    ${n.darkness === 'partial' || n.darkness === 'twilight' ? '<p class="soft">It never gets fully dark at this time of year.</p>' : ''}
    <div class="nightpic"><div class="sky" style="background:${nightGradient(n)}">${sky}${cover ? cloudShape(n, cover) : ''}<em id="nowMark"></em></div>
    <div class="moonlane">${lane}</div>
    <div class="ends"><span>Sunset<br>${n.sunset ? at(n.sunset) : 'none'}</span>${between ? `<span>${n.darkness === 'full' ? 'Fully dark' : 'Darkest'}<br>${between}</span>` : ''}<span>Sunrise<br>${n.sunrise ? at(n.sunrise) : 'none'}</span></div></div>
    <p class="moonline">${moonIcon(n.moon.illuminated, n.moon.waxing)}Moon ${lit}% lit, ${when}</p>
    ${cover ? `<p class="moonline">${CLOUD_ICON}${cloudWords(n, cover)}</p>` : ''}${note ? `<p class="cloudnote">${note}</p>` : ''}`;
}

const BLOCKER: Record<number, string> = { [Kind.Tree]: 'tree', [Kind.Building]: 'building' };

/**
 * Looking straight up: the middle is overhead, the rim is the ground, and north is at the top as on the map.
 * The rim is coloured by what blocks you in that direction, in the same colours as the map.
 */
export function skyDome(h: Horizon): string {
  const R = 40, STEP = 4;
  const at = (b: number, r: number) => {
    const a = (b / BINS) * 2 * Math.PI;
    return `${(50 + Math.sin(a) * r).toFixed(1)} ${(50 - Math.cos(a) * r).toFixed(1)}`;
  };
  const shapes: Record<string, string> = {};
  for (let b = 0; b < BINS; b += STEP) {
    // The tallest thing in this direction decides both the height and the colour.
    let top = b;
    for (let k = b; k < b + STEP; k++) if (h.alt[k] > h.alt[top]) top = k;
    if (h.alt[top] < 1) continue;
    const r = (R * (90 - Math.min(90, h.alt[top]))) / 90, end = b + STEP + 0.4;
    const kind = BLOCKER[h.kind[top]] ?? 'hill';
    shapes[kind] = `${shapes[kind] ?? ''}M${at(b, R)}L${at(end, R)}L${at(end, r)}L${at(b, r)}Z`;
  }
  return `<svg viewBox="0 0 100 100" role="img" aria-label="Your open sky, looking straight up"><circle cx="50" cy="50" r="${R}"/>${Object.entries(shapes).map(([kind, d]) => `<path class="${kind}" d="${d}"/>`).join('')}
    <text x="50" y="8">N</text><text x="50" y="99">S</text><text x="96" y="53.5">E</text><text x="4" y="53.5">W</text></svg>`;
}
