/** The whole way round your garden, flattened: direction across, height above the ground up. */
import { compass } from '../geo/local';
import { BINS, type Horizon } from '../scene/horizon';
import { Kind } from '../scene/surface';
import type { Plan, Point } from '../sky/planner';
import { blockerName, clock, direction } from './format';
import type { Cover } from '../data/weather';
import { density, noiseAt } from './clouds';
import { COLORS } from './map';

/** Size of the cloud picture, stretched to fit: about 0.8 degrees across and up. */
const CW = 480, CH = 120;
const PAD = { l: 44, r: 16, t: 84, b: 34 };
const FILL: Record<number, string> = { [Kind.Tree]: COLORS.tree, [Kind.Building]: COLORS.building, [Kind.Hill]: COLORS.hill, [Kind.Open]: COLORS.hill };

export class SkylineView {
  private data: { h: Horizon; plan: Plan | null; now: Point | null; zone: string; minAlt: number; south: boolean } | null = null;
  private tip: HTMLElement;
  private svg: SVGSVGElement;
  private centre = 180;
  private sky: { cover: Cover; t: number } | null = null;

  constructor(private el: HTMLElement) {
    el.innerHTML = `<div class="legend">
      <span><i style="background:${COLORS.tree}"></i>Trees and hedges</span><span><i style="background:${COLORS.building}"></i>Buildings</span>
      <span><i style="background:${COLORS.hill}"></i>Ground and hills</span><span><i class="line" style="background:${COLORS.target}"></i>Your target, solid while in view</span></div>
      <canvas class="clouds" width="${CW}" height="${CH}" hidden></canvas>
      <svg role="img" aria-label="Skyline all the way round your tripod"></svg><div class="tip" hidden></div>`;
    this.svg = el.querySelector('svg')!;
    this.tip = el.querySelector('.tip')!;
    this.svg.addEventListener('pointermove', (e) => this.hover(e));
    this.svg.addEventListener('pointerleave', () => { this.tip.hidden = true; this.svg.querySelector('.cross')?.setAttribute('visibility', 'hidden'); });
    new ResizeObserver(() => this.draw()).observe(el);
  }

  set(h: Horizon, plan: Plan | null, now: Point | null, zone: string, minAlt: number, south: boolean) {
    this.data = { h, plan, now, zone, minAlt, south };
    this.draw();
  }

  /** Call before `set`, which draws them. */
  setClouds(cover: Cover | null, t: number) { this.sky = cover && { cover, t }; }

  private drawClouds() {
    const c = this.el.querySelector<HTMLCanvasElement>('.clouds')!;
    c.hidden = !this.sky;
    if (!this.sky) return;
    const { cover, t } = this.sky, ctx = c.getContext('2d')!, img = ctx.createImageData(CW, CH);
    // The amount changes slowly across the sky, so work it out every 15 degrees and blend in between.
    const nx = 24, ny = 6, amount = Float32Array.from({ length: (nx + 1) * (ny + 1) }, (_, i) =>
      cover(t, ((i % (nx + 1)) * 15 + this.centre + 180) % 360, 90 - Math.floor(i / (nx + 1)) * 15));
    for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) {
      const gx = (x / CW) * nx, gy = (y / CH) * ny, i = Math.floor(gx), j = Math.floor(gy), fx = gx - i, fy = gy - j, o = j * (nx + 1) + i;
      const a = (amount[o] * (1 - fx) + amount[o + 1] * fx) * (1 - fy) + (amount[o + nx + 1] * (1 - fx) + amount[o + nx + 2] * fx) * fy;
      img.data.set([232, 238, 241, 255 * density(noiseAt((x / CW) * 360 + this.centre + 180, 90 - ((y + 0.5) / CH) * 90), a)], (y * CW + x) * 4);
    }
    ctx.putImageData(img, 0, 0);
  }

  private size() { return { w: this.el.clientWidth, h: this.el.clientHeight }; }
  private x(az: number) {
    const off = ((az - this.centre + 540) % 360) / 360;
    return PAD.l + off * (this.size().w - PAD.l - PAD.r);
  }
  private y(alt: number) {
    const h = this.size().h;
    return h - PAD.b - (alt / 90) * (h - PAD.t - PAD.b);
  }

  private draw() {
    const { w, h } = this.size();
    if (!this.data || !w || !h) return;
    const { h: hz, plan, now, zone, minAlt, south } = this.data;
    // Keep the chosen target's track in one piece, in the middle.
    const mid = plan ? plan.path.find((p) => p.t >= (plan.best.from.t + plan.best.to.t) / 2)! : null;
    this.centre = mid ? Math.round(mid.az / 45) * 45 : south ? 0 : 180;
    this.drawClouds();
    const x = (a: number) => this.x(a), y = (a: number) => this.y(a);
    let s = '';
    for (const alt of [0, 30, 60, 90]) s += `<line class="grid" x1="${PAD.l}" x2="${w - PAD.r}" y1="${y(alt)}" y2="${y(alt)}"/><text x="${PAD.l - 8}" y="${y(alt) + 4}" text-anchor="end">${alt}°</text>`;
    s += `<line class="limit" x1="${PAD.l}" x2="${w - PAD.r}" y1="${y(minAlt)}" y2="${y(minAlt)}"/>`;
    const bw = (w - PAD.l - PAD.r) / BINS + 0.6;
    for (let b = 0; b < BINS; b++) {
      const top = Math.max(hz.alt[b], 0.4);
      s += `<rect x="${(x((b * 360) / BINS)).toFixed(1)}" width="${bw.toFixed(2)}" y="${y(top).toFixed(1)}" height="${(y(0) - y(top)).toFixed(1)}" fill="${FILL[hz.kind[b]]}"/>`;
    }
    for (let a = 0; a < 360; a += w > 700 ? 45 : 90) s += `<text x="${x(a + 0.01)}" y="${h - 12}" text-anchor="middle" class="dir">${compass(a)}</text>`;
    s += `<text class="note" x="${PAD.l + 6}" y="${y(minAlt) - 7}">Too low below ${minAlt}°</text>`;
    if (plan) {
      const seg = (keep: (p: Point) => boolean) => {
        let d = '', pen = false, last = 0;
        for (const p of plan.path) {
          const px = x(p.az);
          if (p.alt < 0 || !keep(p)) { pen = false; continue; }
          if (Math.abs(px - last) > w / 2) pen = false;
          d += `${pen ? 'L' : 'M'}${px.toFixed(1)} ${y(p.alt).toFixed(1)}`;
          pen = true; last = px;
        }
        return d;
      };
      s += `<path class="path faint" d="${seg(() => true)}"/><path class="path" d="${seg((p) => p.clear && p.dark)}"/>`;
      for (const [p, dy] of [[plan.best.from, 22], [plan.best.to, 22]] as const) s += `<circle class="end" cx="${x(p.az)}" cy="${y(p.alt)}" r="4"/><text class="time" x="${x(p.az)}" y="${y(p.alt) + dy}" text-anchor="middle">${clock(p.t, zone)}</text>`;
      if (now && now.alt > 0) s += `<circle class="now" cx="${x(now.az)}" cy="${y(now.alt)}" r="7"/>`;
    }
    s += `<line class="cross" visibility="hidden" y1="${PAD.t}" y2="${h - PAD.b}"/>`;
    this.svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    this.svg.innerHTML = s;
  }

  private hover(e: PointerEvent) {
    if (!this.data) return;
    const r = this.svg.getBoundingClientRect(), { w } = this.size();
    const px = Math.min(w - PAD.r - 1, Math.max(PAD.l, e.clientX - r.left));
    const az = (((px - PAD.l) / (w - PAD.l - PAD.r)) * 360 + this.centre + 180) % 360;
    const b = Math.floor((az / 360) * BINS) % BINS;
    const { h } = this.data;
    const cross = this.svg.querySelector('.cross')!;
    cross.setAttribute('x1', String(px)); cross.setAttribute('x2', String(px)); cross.setAttribute('visibility', 'visible');
    this.tip.hidden = false;
    this.tip.style.left = `${Math.min(w - 210, px + 12)}px`;
    this.tip.innerHTML = `<b>${direction(az)[0].toUpperCase()}${direction(az).slice(1)}, ${Math.round(az)}°</b>`
      + (h.alt[b] < 1 ? 'Clear down to the ground' : `Blocked up to ${Math.round(h.alt[b])}° by ${blockerName(h.kind[b])}${h.distance[b] ? `, ${Math.round(h.distance[b])} m away` : ''}`);
  }
}
