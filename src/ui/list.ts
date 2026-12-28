import { fieldOfView, type Plan, type Rig } from '../sky/planner';
import type { Night } from '../sky/night';
import { compass } from '../geo/local';
import { clock, duration, esc, steps, surveyImage } from './format';
import type { Cover } from '../data/weather';
import { CLOUD_ICON } from './clouds';
import { nightPercent } from './graphics';
import { gearTip } from '../support';

export const PAGE = 12;

/** The night from sunset to sunrise, filled in while the target is in view and faded where cloud is forecast. */
export function nightBar(plan: Plan, night: Night, cover: Cover | null): string {
  const fill = (from: number, to: number) => {
    if (!cover) return '';
    const stops = Array.from({ length: 13 }, (_, i) => `rgb(242 182 50 / ${(1 - 0.8 * cover(from + ((to - from) * i) / 12)).toFixed(2)})`);
    return `;background:linear-gradient(90deg,${stops.join(',')})`;
  };
  const bits = plan.windows.map((w) => `<i style="left:${nightPercent(night, w.from.t).toFixed(1)}%;width:${(nightPercent(night, w.to.t) - nightPercent(night, w.from.t)).toFixed(1)}%${fill(w.from.t, w.to.t)}"></i>`);
  return `<span class="bar" aria-hidden="true">${bits.join('')}</span>`;
}

function frameSvg(plan: Plan, rig: Rig): string {
  const t = plan.target, f = fieldOfView(rig);
  // A little wider than the camera, so you can see what falls just outside the frame.
  const zoom = 1.25, W = 360, H = Math.round((W * f.h) / f.w);
  const inner = { w: W / zoom, h: H / zoom };
  return `<figure class="frame"><img src="${esc(surveyImage(t.ra, t.dec, f.w * zoom, f.h * zoom, 720))}" width="${W}" height="${H}" alt="Infrared survey picture of ${esc(t.name ?? t.code)}" loading="lazy">
    <svg viewBox="0 0 ${W} ${H}" aria-hidden="true"><rect x="${(W - inner.w) / 2}" y="${(H - inner.h) / 2}" width="${inner.w}" height="${inner.h}"/></svg>
    <figcaption>The outline is your camera frame. This picture is infrared, so colours and nebulae will look different in yours. Image: <a href="https://unwise.me/" target="_blank" rel="noopener">unWISE / NASA/JPL-Caltech / D. Lang (Perimeter Institute)</a>, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>.</figcaption></figure>`;
}

function detail(p: Plan, night: Night, rig: Rig): string {
  const t = p.target;
  const facts: [string, string][] = [
    ['Longest in view', duration(p.minutes)],
    ['Size', t.maj >= 60 ? `${(t.maj / 60).toFixed(1)}° across` : `${t.maj} arcminutes across`],
    ['Moon', p.moonUp ? `Up, ${Math.round(p.moonSeparation)}° away` : 'Out of the way'],
  ];
  if (p.cloud !== null) facts.push(['Cloud', `${Math.round(p.cloud * 100)}% on average${p.clearest ? `, clearest ${clock(p.clearest.from, night.zone)} to ${clock(p.clearest.to, night.zone)}` : ''}`]);
  if (p.meridian) facts.push(['Meridian flip', `About ${clock(p.meridian.t, night.zone)}`]);
  facts.push(['Coordinates', `RA ${(t.ra / 15).toFixed(3)}h, Dec ${t.dec.toFixed(3)}°`]);
  const session = steps(p, night.zone).map((s) => `<li class="${s.clear ? 'clear' : ''}"><time>${s.time}</time><div><b>${s.title}</b><span>${s.note}</span></div></li>`);
  return `<div class="detail"><ol class="steps">${session.join('')}</ol>
    <button class="primary" data-garden>See it from your garden</button>
    ${frameSvg(p, rig)}
    ${gearTip(t, rig)}
    <dl>${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl></div>`;
}

export function renderList(el: HTMLElement, plans: Plan[], selected: string | null, expanded: boolean, night: Night, rig: Rig, limit: number, cover: Cover | null) {
  el.innerHTML = plans.slice(0, limit).map((p) => {
    const t = p.target, chosen = t.id === selected, open = chosen && expanded, { from, to } = p.best;
    return `<li class="${chosen ? 'chosen' : ''}"><button class="row" data-id="${esc(t.id)}" aria-expanded="${open}">
      <span class="who"><b>${esc(t.name ?? t.code)}</b> <span>${esc(t.name ? t.code : t.type)}</span></span>
      <span class="when">${clock(from.t, night.zone)} to ${clock(to.t, night.zone)}</span>
      <span class="where">${compass(from.az)} to ${compass(to.az)}, up to ${Math.round(p.peak.alt)}°</span><span class="ease">${p.difficulty}${p.cloud === null ? '' : ` <span class="cover" title="Average cloud while it is in view">${CLOUD_ICON}${Math.round(p.cloud * 100)}%</span>`}</span>
      ${nightBar(p, night, cover)}</button>${open ? detail(p, night, rig) : ''}</li>`;
  }).join('') + (plans.length > limit ? `<li><button class="more" data-more>Show ${Math.min(PAGE, plans.length - limit)} more</button></li>` : '');
}
