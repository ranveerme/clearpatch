import { fieldOfView, type Plan, type Rig } from '../sky/planner';
import type { Night } from '../sky/night';
import { compass } from '../geo/local';
import { clock, duration, esc, story, surveyImage } from './format';

const pct = (t: number, n: Night) => (100 * (t - n.start.getTime())) / (n.end.getTime() - n.start.getTime());

/** The night from sunset to sunrise, with the clear stretches filled in. */
export function nightBar(plan: Plan, night: Night): string {
  const bits = plan.windows.map((w) => `<i style="left:${pct(w.from.t, night).toFixed(1)}%;width:${(pct(w.to.t, night) - pct(w.from.t, night)).toFixed(1)}%"></i>`);
  return `<span class="bar" aria-hidden="true">${bits.join('')}</span>`;
}

function frameSvg(plan: Plan, rig: Rig): string {
  const t = plan.target, f = fieldOfView(rig);
  // A little wider than the camera, so you can see what falls just outside the frame.
  const zoom = 1.25, W = 360, H = Math.round((W * f.h) / f.w);
  const inner = { w: W / zoom, h: H / zoom };
  return `<figure class="frame"><img src="${esc(surveyImage(t.ra, t.dec, f.w * zoom, f.h * zoom, 720))}" width="${W}" height="${H}" alt="Survey photograph of ${esc(t.name ?? t.code)}" loading="lazy">
    <svg viewBox="0 0 ${W} ${H}" aria-hidden="true"><rect x="${(W - inner.w) / 2}" y="${(H - inner.h) / 2}" width="${inner.w}" height="${inner.h}"/></svg>
    <figcaption>The outline is your camera frame. Image: Digitized Sky Survey, a professional long exposure.</figcaption></figure>`;
}

function detail(p: Plan, night: Night, rig: Rig): string {
  const t = p.target;
  const size = t.maj >= 60 ? `${(t.maj / 60).toFixed(1)}° across` : `${t.maj} arcminutes across`;
  const facts: [string, string][] = [
    ['Clear for', p.windows.length > 1 ? `${duration(p.minutes)}, the longest of ${p.windows.length} gaps` : duration(p.minutes)],
    ['Difficulty', p.difficulty],
    ['Size', size],
    ['Moon', p.moonUp ? `Up, ${Math.round(p.moonSeparation)}° away` : 'Out of the way'],
  ];
  if (p.meridian) facts.push(['Meridian flip', `Around ${clock(p.meridian.t, night.zone)}, on an equatorial mount`]);
  const fmt = (x: number) => x.toFixed(3);
  facts.push(['Coordinates', `RA ${fmt(t.ra / 15)}h, Dec ${fmt(t.dec)}°`]);
  return `<div class="detail"><p>${story(p, night.zone)}</p>${frameSvg(p, rig)}
    <dl>${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>
    <button class="primary" data-garden>See it from your garden</button></div>`;
}

export function renderList(el: HTMLElement, plans: Plan[], selected: string | null, night: Night, rig: Rig, limit: number) {
  el.innerHTML = plans.slice(0, limit).map((p) => {
    const t = p.target, open = t.id === selected, { from, to } = p.best;
    return `<li class="${open ? 'open' : ''}"><button class="row" data-id="${esc(t.id)}" aria-expanded="${open}">
      <span class="who"><b>${esc(t.name ?? t.code)}</b>${t.name ? `<span>${esc(t.code)}</span>` : `<span>${esc(t.type)}</span>`}</span>
      <span class="when">${clock(from.t, night.zone)} to ${clock(to.t, night.zone)}</span>
      <span class="where">${compass(from.az)} to ${compass(to.az)}, up to ${Math.round(p.peak.alt)}°</span><span class="ease">${p.difficulty}</span>
      ${nightBar(p, night)}</button>${open ? detail(p, night, rig) : ''}</li>`;
  }).join('') + (plans.length > limit ? `<li><button class="more" data-more>Show ${Math.min(30, plans.length - limit)} more of ${plans.length}</button></li>` : '');
}
