/** The cloud map: real clouds from the last two hours, or the forecast for the next five days, over your whole country. */
import type { LatLon } from '../geo/local';
import { FORECAST_CREDIT, FORECAST_LINK, forecastBox, forecastTimes, loadMoment, newestRun } from '../data/cloudmap';
import { loadFrame, satelliteFrames, sourceFor, type Box } from '../data/satellite';
import { clock } from './format';
import type { MapView } from './map';

type Mode = 'live' | 'forecast';
interface Shot { t: number; job?: Promise<string | null>; url?: string }

const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class CloudMap {
  private job: AbortController | null = null;
  private site: LatLon | null = null;
  private zone = 'UTC';
  private mode: Mode = 'live';
  private box: Box | null = null;
  private shots: Shot[] = [];
  private fetchShot: (s: Shot) => Promise<string | null> = async () => null;
  private index = 0;
  /** Changes whenever playing starts or stops, so an old loop knows to give up. */
  private playing = 0;
  private runs = 0;

  constructor(private map: MapView) {
    $('#cloudMode').addEventListener('click', (e) => {
      const mode = (e.target as HTMLElement).dataset.clouds as Mode | undefined;
      if (mode && mode !== this.mode) void this.start(mode);
    });
    $('#cloudTime').addEventListener('input', () => { this.pause(); void this.go(Number($<HTMLInputElement>('#cloudTime').value)); });
    $('#cloudPlay').addEventListener('click', () => { if (this.playing) this.pause(); else void this.play(); });
  }

  get isOpen() { return !!this.job; }

  open(site: LatLon, zone: string) {
    this.site = site;
    this.zone = zone;
    this.map.openClouds(site, forecastBox(site));
    $('#live').setAttribute('aria-pressed', 'true');
    $('#live').textContent = 'Back to your garden';
    $('#sat').hidden = $('#cloudDock').hidden = false;
    $('#cloudMode').hidden = !sourceFor(site);
    void this.start(sourceFor(site) ? 'live' : 'forecast');
  }

  close() {
    this.job?.abort();
    this.job = null;
    this.pause();
    this.map.closeClouds();
    $('#live').setAttribute('aria-pressed', 'false');
    $('#live').textContent = 'Cloud map';
    $('#sat').hidden = $('#cloudDock').hidden = true;
  }

  private async start(mode: Mode) {
    this.job?.abort();
    this.pause();
    const { signal } = (this.job = new AbortController());
    this.mode = mode;
    this.shots = [];
    this.index = 0;
    this.map.showClouds(null);
    document.querySelectorAll<HTMLElement>('[data-clouds]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.clouds === mode)));
    $('#cloudTrack').innerHTML = $('#cloudClock').textContent = $('#satNote').innerHTML = '';
    $<HTMLInputElement>('#cloudTime').disabled = $<HTMLButtonElement>('#cloudPlay').disabled = true;
    $('#satTitle').textContent = mode === 'live' ? 'Getting the satellite pictures' : 'Getting the cloud forecast';
    try {
      await (mode === 'live' ? this.startLive(signal) : this.startForecast(signal));
    } catch (err) {
      if (signal.aborted) return;
      console.warn(err);
      $('#satTitle').textContent = mode === 'live' ? 'The satellite pictures could not be loaded' : 'The cloud forecast could not be loaded';
      $('#satNote').textContent = 'Try again in a few minutes.';
    }
  }

  private async startLive(signal: AbortSignal) {
    const { box, frames, credit, link } = await satelliteFrames(this.site!, innerWidth > 820 ? 1400 : 900, AbortSignal.any([signal, AbortSignal.timeout(20e3)]));
    // The newest picture matters most, so show it as soon as it is here and fetch the rest behind it.
    let newest = null;
    while (!newest && frames.length && !signal.aborted) newest = await loadFrame(frames.pop()!);
    if (signal.aborted) return;
    if (!newest) throw new Error('Satellite: no pictures');
    this.box = box;
    this.note('White is high cloud. At night, blue is low cloud and the yellow dots are towns.', credit, link);
    this.fetchShot = async (s) => s.url ?? null;
    this.setShots([newest]);
    await this.go(0);
    const rest = (await Promise.all(frames.map(loadFrame))).filter((f) => !!f);
    if (signal.aborted || !rest.length) return;
    this.setShots([...rest, newest], rest.length);
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) void this.play();
  }

  private async startForecast(signal: AbortSignal) {
    const box = forecastBox(this.site!), run = await newestRun(AbortSignal.any([signal, AbortSignal.timeout(20e3)]));
    if (signal.aborted) return;
    const times = forecastTimes(run, Date.now());
    if (!times.length) throw new Error('Cloud map: out of date');
    this.box = box;
    this.note('The whiter it is, the more cloud. It moves in steps of three hours, and gets less certain after two or three days.', FORECAST_CREDIT, FORECAST_LINK);
    const shots: Shot[] = times.map((t) => ({ t }));
    this.fetchShot = (s) => loadMoment(run, s.t, box).catch((err) => { console.warn(err); return null; });
    signal.addEventListener('abort', () => shots.forEach((s) => void s.job?.then((url) => url && URL.revokeObjectURL(url))));
    this.setShots(shots);
    await this.go(0);
  }

  private note(text: string, credit: string, link: string) {
    $('#satNote').innerHTML = `<span class="why">${text}</span> <a href="${link}" target="_blank" rel="noopener">${credit}</a>`;
  }

  private setShots(shots: Shot[], index = 0) {
    this.shots = shots;
    this.index = index;
    const slider = $<HTMLInputElement>('#cloudTime'), last = shots.length - 1;
    slider.max = String(last);
    slider.value = String(index);
    slider.disabled = $<HTMLButtonElement>('#cloudPlay').disabled = last < 1;
    // Name each day where it starts, or every half hour for the satellite.
    const day = new Intl.DateTimeFormat('en-GB', { timeZone: this.zone, weekday: 'short' });
    const label = (s: Shot, i: number) => {
      if (this.mode === 'live') return s.t % 1800e3 === 0 ? clock(s.t, this.zone) : '';
      return i && day.format(s.t) !== day.format(shots[i - 1].t) ? day.format(s.t) : '';
    };
    $('#cloudTrack').innerHTML = last < 1 ? '' : shots.map((s, i) => { const l = label(s, i); return l && `<em style="left:${((100 * i) / last).toFixed(1)}%">${l}</em>`; }).join('');
  }

  private load(i: number): Promise<string | null> {
    const s = this.shots[i];
    return (s.job ??= this.fetchShot(s).then((url) => { if (!url) s.job = undefined; return url; }));
  }

  /** Shows one moment. Resolves once its picture is up, or once you have moved on to another. */
  private async go(i: number) {
    const { shots } = this, s = shots[i];
    if (!s) return;
    this.index = i;
    const slider = $<HTMLInputElement>('#cloudTime');
    slider.value = String(i);
    const at = clock(s.t, this.zone), day = (weekday: 'short' | 'long') => new Intl.DateTimeFormat('en-GB', { timeZone: this.zone, weekday }).format(s.t);
    const ago = Math.round((Date.now() - s.t) / 60e3);
    const title = this.mode === 'live'
      ? `Real clouds at ${at}, ${ago < 90 ? `${ago} minutes` : `${Math.round(ago / 60)} hours`} ago`
      : `Forecast for ${day('long')} at ${at}`;
    $('#cloudClock').textContent = this.mode === 'live' ? at : `${day('short')} ${at}`;
    slider.setAttribute('aria-valuetext', title);
    $('#satTitle').textContent = title;
    // While you drag past hours that aren't here yet, only ask for the one you stop on.
    if (!s.job) {
      this.map.dimClouds(true);
      await wait(this.playing ? 0 : 120);
      if (this.shots !== shots || this.index !== i) return;
    }
    const url = await this.load(i);
    if (this.shots !== shots || this.index !== i || !this.job) return;
    if (!url) { $('#satTitle').textContent = `${title} could not be loaded`; return; }
    this.map.showClouds(this.box, url);
    // Have the next one or two ready, without fetching all five days for someone who only wants a glance.
    for (let k = i + 1; k <= Math.min(i + (this.playing ? 2 : 1), shots.length - 1); k++) void this.load(k);
  }

  private pause() {
    this.playing = 0;
    $('#cloudPlay').textContent = 'Play';
  }

  private async play() {
    const run = (this.playing = ++this.runs), { shots } = this;
    $('#cloudPlay').textContent = 'Pause';
    if (this.index === shots.length - 1) await this.go(0);
    while (this.playing === run && this.shots === shots) {
      const last = this.index === shots.length - 1;
      await wait(last ? 2500 : this.mode === 'live' ? 450 : 500);
      if (this.playing !== run) return;
      await this.go(last ? 0 : this.index + 1);
    }
  }
}
