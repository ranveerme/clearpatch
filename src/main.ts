import '@fontsource-variable/atkinson-hyperlegible-next';
import 'leaflet/dist/leaflet.css';
import './style.css';
import type { LatLon } from './geo/local';
import { LocalFrame } from './geo/local';
import { locate } from './data/geocode';
import { loadClouds, nightCover, type Clouds, type Cover } from './data/weather';
import { loadFrame, satelliteFrames, sourceFor, type Frame } from './data/satellite';
import { loadSurroundings, SLACK, type Loaded } from './data/load';
import { buildSurface, cell, type Edit, type Surface } from './scene/surface';
import { computeHorizon, openSky, toHorizonFile, type Horizon } from './scene/horizon';
import { computeNight, tonight, zoneOf, type Night } from './sky/night';
import { planNight, type Plan, type Target } from './sky/planner';
import { countVisit } from './stats';
import { addressBox } from './ui/address';
import { clock, esc } from './ui/format';
import { CLOUD_ICON } from './ui/clouds';
import { nightGradient, nightPercent, nightPicture, skyDome } from './ui/graphics';
import { PAGE, renderList } from './ui/list';
import { MapView, type Tool } from './ui/map';
import { SkylineView } from './ui/skyline';
import { AFFILIATE_LINK, DONATE_URL, PRODUCTS, SHOP_LABEL, SHOP_NOTE, shopLink } from './support';
import type { Constellations, GardenView, Star } from './ui/garden';

const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const KEY = 'clearpatch';

const saved = {
  site: null as LatLon | null, name: '', edits: [] as Edit[],
  sensor: '23.5x15.6', focal: 400, minAlt: 20, margin: 2, kind: 'galaxy',
};
// Everything stays in this browser. The site's own server only passes tree-height files through, and stores nothing.
try { Object.assign(saved, JSON.parse(localStorage.getItem(KEY) ?? '{}')); } catch { /* start fresh */ }
// A looked-up address is only shown, never stored. What gets saved is the spot you place yourself.
let placed = true;
const save = () => {
  const keep = placed ? saved : { ...saved, site: null, name: '' };
  try { localStorage.setItem(KEY, JSON.stringify(keep)); } catch { /* private window */ }
};

const json = async <T>(file: string): Promise<T> => (await fetch(`${import.meta.env.BASE_URL}data/${file}`)).json();
const targets = json<Target[]>('targets.json');

let loaded: Loaded | null = null;
let surface: Surface | null = null;
let horizon: Horizon | null = null;
let night: Night | null = null;
let plans: Plan[] = [];
let selected: string | null = null;
let time = 0;
let limit = PAGE;
let expanded = false;
let view: 'map' | 'skyline' | 'garden' = 'map';
let sort = 'best';
let editing: string | null = null;
let heightsOn = true;
// Clouds always start switched on, so a forgotten switch can't hide bad weather.
let cloudsOn = true;
let forecast: { site: LatLon; at: number; state: 'loading' | 'ready' | 'failed'; clouds: Clouds | null; job: Promise<void> } | null = null;
let cover: Cover | null = null;
/** True once you choose a target yourself, so new weather doesn't swap it for another. */
let chosen = false;
let loading: AbortController | null = null;
let garden: Promise<GardenView> | null = null;

const map = new MapView($('#map'), {
  onPlace: (p) => {
    if (!saved.site) return;
    const first = !placed;
    placed = true;
    if (first) time = 0; // jump to the start of the first target
    void setSite(p, first ? 'Your garden' : saved.name, false);
    setTool('move');
  },
  onAdd: (type, p) => {
    const e: Edit = { id: crypto.randomUUID(), type, ...p, radius: type === 'building' ? 4 : 3, height: type === 'building' ? 6 : 8 };
    saved.edits.push(e);
    setTool('move');
    openEditor(e.id);
    resurface();
  },
  onSelect: (id) => openEditor(id),
});
const skyline = new SkylineView($('#skyline'));

const rig = () => { const [w, h] = saved.sensor.split('x').map(Number); return { sensorW: w, sensorH: h, focal: saved.focal }; };
const shown = () => {
  const p = plans.filter((x) => saved.kind === 'all' || x.target.kind === saved.kind || (saved.kind === 'nebula' && x.target.kind === 'planetary'));
  if (sort === 'time') p.sort((a, b) => a.best.from.t - b.best.from.t || b.score - a.score);
  if (sort === 'long') p.sort((a, b) => b.minutes - a.minutes || b.score - a.score);
  return p;
};
const current = () => plans.find((p) => p.target.id === selected) ?? null;

/** Gets the cloud forecast, unless there is already a fresh one for this area. */
function refreshClouds(p: LatLon): Promise<void> {
  const near = forecast && Math.abs(forecast.site.lat - p.lat) < 0.02 && Math.abs(forecast.site.lon - p.lon) < 0.02;
  if (near && forecast!.state !== 'failed' && Date.now() - forecast!.at < 3600e3) return forecast!.job;
  const f: NonNullable<typeof forecast> = { site: p, at: Date.now(), state: 'loading', clouds: near ? forecast!.clouds : null, job: Promise.resolve() };
  forecast = f;
  f.job = loadClouds(p, AbortSignal.timeout(15e3)).then((c) => { f.clouds = c; f.state = 'ready'; }, (err) => { console.warn(err); f.state = 'failed'; })
    .then(() => { if (forecast === f && horizon) void replan(); });
  return f.job;
}

// ---------- the pipeline: place, surroundings, skyline, night, plan ----------

async function setSite(p: LatLon, name: string, recentre: boolean) {
  saved.site = p;
  saved.name = name;
  save();
  if (live) stopLive();
  $('#app').dataset.stage = 'ready';
  $('.find').classList.remove('again');
  $('#placeName').textContent = name;
  $('#hint').hidden = true;
  map.resize();
  map.setSite(p, recentre);
  const weather = refreshClouds(p);

  const move = loaded && new LocalFrame(loaded.site).toLocal(p);
  if (move && Math.hypot(move.x, move.y) < SLACK) return resurface();

  loading?.abort();
  const job = (loading = new AbortController());
  if (!move || Math.hypot(move.x, move.y) > 1000) { night = null; $<HTMLInputElement>('#date').value = tonight(zoneOf(p)); }
  loaded = surface = horizon = null;
  plans = [];
  selected = null;
  chosen = false;
  $('#list').innerHTML = '';
  $('#count').textContent = '';
  $('#dome').innerHTML = $('#night').innerHTML = '';
  status('Measuring the trees and buildings around you', true);
  try {
    const got = await loadSurroundings(p, job.signal);
    // Usually here already. A slow forecast fills in when it arrives.
    await Promise.race([weather, new Promise((r) => setTimeout(r, 1500))]);
    if (loading !== job) return;
    loaded = got;
    resurface();
  } catch (err) {
    if (job.signal.aborted) return;
    console.error(err);
    status('Your surroundings could not be loaded. Check your connection, then choose your place again.');
  }
}

function status(text: string, busy = false, warnings: string[] = [], source = '') {
  $('#open').classList.toggle('busy', busy);
  $('#open').textContent = text;
  $('#about').hidden = !source;
  $('#source').textContent = source;
  $('#warnings').innerHTML = warnings.map((w) => `<p>${esc(w)}</p>`).join('');
}

function resurface() {
  save();
  if (!loaded || !saved.site) return;
  surface = buildSurface(saved.site, loaded.sources, saved.edits);
  horizon = computeHorizon(surface, loaded.hills);
  const source = {
    scan: 'Heights come from a 1 m laser scan of England. It can be a few years old, so check it against what you see.',
    trees: 'Tree heights are estimated from satellite pictures, and building heights from OpenStreetMap. Check them against what you see.',
    map: 'Only OpenStreetMap was available, so many trees will be missing. Add yours on the map.',
    none: 'Nothing is known about what is around you. Add your trees and buildings on the map.',
  }[loaded.quality];
  map.setSurface(surface, heightsOn);
  map.setEdits(saved.edits, editing);
  if (!placed) {
    // The address itself is usually a roof, so any answer from there would be misleading.
    status('Click your garden on the map to see your sky', false, loaded.problems);
    $('#dome').innerHTML = '';
    return void replan();
  }
  const warnings = [...loaded.problems];
  if (surface.height[cell(0, 0)] > 2) warnings.push('Your tripod is under a tree or on a roof. Drag it to the exact spot.');
  const open = Math.round(openSky(horizon, saved.minAlt) * 100);
  status(`${open}% of the useful sky is open`, false, warnings, `${source} The useful sky is everything above ${saved.minAlt}°. In the circle you are looking straight up: the dark middle is open, and the edge is blocked by trees (green), buildings (blue) or higher ground (grey).`);
  $('#dome').innerHTML = skyDome(horizon);
  if (garden) void garden.then((g) => surface && g.setSurroundings(surface, loaded?.hills ?? null));
  void replan();
}

async function replan() {
  const all = await targets;
  if (!surface || !horizon) return;
  const date = $<HTMLInputElement>('#date').value || tonight(zoneOf(surface.site));
  $<HTMLInputElement>('#date').value = date;
  night = computeNight(surface.site, date);
  const known = nightCover(forecast?.clouds ?? null, +night.start, +night.end);
  cover = cloudsOn ? known : null;
  $('#clouds').hidden = !known;
  $('#live').hidden = !sourceFor(surface.site);
  plans = !placed ? [] : planNight(all, night, horizon, { minAlt: saved.minAlt, margin: saved.margin, rig: rig(), cloud: cover });

  const slider = $<HTMLInputElement>('#time');
  slider.min = String(night.start.getTime());
  slider.max = String(night.end.getTime());
  slider.step = String(60e3);
  if (!current() || !chosen) {
    const before = selected;
    selected = shown()[0]?.target.id ?? null;
    const p = current();
    if (before && p && before !== selected && (time < p.best.from.t || time > p.best.to.t)) time = p.clearest?.from ?? p.best.from.t;
  }
  if (time < +slider.min || time > +slider.max) {
    const now = Date.now();
    time = now > +slider.min && now < +slider.max ? now : (current()?.clearest?.from ?? current()?.best.from.t ?? +(night.dark?.from ?? night.start));
  }
  $('#night').innerHTML = nightPicture(night, cover, cloudNote(!!known));
  $('.sections').style.setProperty('--night', nightGradient(night));
  drawList();
  tick();
}

function cloudNote(known: boolean): string {
  if (known && !cloudsOn) return 'Clouds are hidden, so targets are ranked as if the sky were clear.';
  if (known) {
    const far = +night!.start - Date.now() > 2 * 864e5 ? 'This far ahead, treat it as a rough guide. ' : '';
    const past = +night!.start < forecast!.clouds!.t[0] ? 'Hours that have already passed use the current cloud. ' : '';
    return `${far}${past}Based on data from <a href="https://www.met.no/en" target="_blank" rel="noopener">MET Norway</a>. How much cloud is in each direction is the forecast, but the exact shapes in the sky views are made up.${sourceFor(surface!.site) ? ' For real clouds, press Live clouds on the map.' : ''}`;
  }
  if (!forecast || forecast.state === 'loading') return 'Getting the cloud forecast.';
  return forecast.state === 'failed' ? 'The cloud forecast could not be loaded, so targets are ranked as if the sky were clear.'
    : 'There is no cloud forecast for this night. It reaches about nine days ahead.';
}

// ---------- drawing ----------

function drawList() {
  if (!night) return;
  const p = shown();
  document.querySelectorAll<HTMLElement>('[data-kind]').forEach((b) => { b.classList.toggle('on', b.dataset.kind === saved.kind); b.setAttribute('aria-pressed', String(b.dataset.kind === saved.kind)); });
  $('#count').textContent = p.length ? `${p.length} in view` : '';
  if (p.length) renderList($('#list'), p, selected, expanded, night, rig(), limit);
  else $('#list').innerHTML = `<li class="empty">${!placed ? 'Your targets appear here once you have placed the tripod.' : night.dark ? 'Nothing of this type clears your skyline for 30 minutes. Try another type, another night, or move the tripod on the map.' : 'There is no darkness on this date. Try a night nearer winter.'}</li>`;
  const pct = (t: number) => (100 * (t - night!.start.getTime())) / (night!.end.getTime() - night!.start.getTime());
  const bar = (a: number, b: number, cls = '') => `<span class="${cls}" style="left:${pct(a)}%;width:${pct(b) - pct(a)}%"></span>`;
  let s = night.dark ? bar(Math.max(+night.start, +night.dark.from), Math.min(+night.end, +night.dark.to)) : '';
  for (const w of current()?.windows ?? []) s += bar(w.from.t, w.to.t, 'win');
  const hours = (+night.end - +night.start) / 3600e3;
  const every = (hours > 10 ? 2 : 1) * (innerWidth < 1100 ? 2 : 1);
  let k = 0;
  for (let t = Math.ceil(+night.start / 3600e3) * 3600e3; t < +night.end; t += 3600e3) if (k++ % every === 0) s += `<em style="left:${pct(t)}%">${clock(t, night.zone)}</em>`;
  $('#nightTrack').innerHTML = s;
}

function tick() {
  if (!night || !horizon || !surface) return;
  $<HTMLInputElement>('#time').value = String(time);
  $('#clock').textContent = clock(time, night.zone);
  $('#nowMark').style.left = `${nightPercent(night, time)}%`;
  const plan = current();
  const now = plan?.path.reduce((a, b) => (Math.abs(b.t - time) < Math.abs(a.t - time) ? b : a)) ?? null;
  map.setSight(surface, plan, now);
  const cloud = cover?.(time) ?? null;
  $('#clouds').innerHTML = `${CLOUD_ICON}<span>${cloud === null ? 'Clouds hidden' : `${Math.round(cloud * 100)}% cloud`}</span>`;
  $('#clouds').title = cloud === null ? 'Show the clouds' : 'Hide the clouds';
  if (view === 'skyline') skyline.setClouds(cover, time);
  if (view === 'skyline') skyline.set(horizon, plan, now, night.zone, saved.minAlt, surface.site.lat < 0);
  if (view === 'garden') {
    const ctx = { night, horizon, plans: shown(), selected: plan, time, rig: rig(), cloud: cover };
    void openGarden().then((g) => g.update(ctx));
  }
}

function openGarden(): Promise<GardenView> {
  return (garden ??= (async () => {
    const [{ GardenView: Garden }, stars, con] = await Promise.all([
      import('./ui/garden'), json<Star[]>('stars.json'), json<Constellations>('constellations.json'),
    ]);
    const g = new Garden($('#garden'), stars, con, (id) => select(id));
    if (surface) g.setSurroundings(surface, loaded?.hills ?? null);
    return g;
  })());
}

function select(id: string) {
  selected = id;
  chosen = true;
  const p = current();
  if (p && (time < p.best.from.t || time > p.best.to.t)) time = p.clearest?.from ?? p.best.from.t;
  drawList();
  tick();
}

// ---------- live clouds ----------

let live: AbortController | null = null;
function stopLive() {
  live?.abort();
  live = null;
  map.showSatellite(null);
  $('#live').setAttribute('aria-pressed', 'false');
  $('#sat').hidden = true;
}

/** Plays the last two hours of satellite pictures over your part of the world. */
async function startLive() {
  if (!surface || !night) return;
  const job = (live = new AbortController()), { signal } = job, zone = night.zone;
  setTool('move');
  $('#hint').hidden = true;
  $('#live').setAttribute('aria-pressed', 'true');
  $('#sat').hidden = false;
  $('#sat').textContent = 'Getting the satellite pictures.';
  try {
    const { box, frames, credit, link } = await satelliteFrames(surface.site, AbortSignal.any([signal, AbortSignal.timeout(20e3)]));
    const showFrame = (f: Frame) => {
      map.showSatellite(box, f.url);
      const ago = Math.round((Date.now() - f.t) / 60e3);
      $('#sat b').textContent = `Real clouds at ${clock(f.t, zone)}, ${ago < 90 ? `${ago} minutes` : `${Math.round(ago / 60)} hours`} ago`;
    };
    // The newest picture matters most, so show it as soon as it is here and fetch the rest behind it.
    let newest: Frame | null = null;
    while (!newest && frames.length && !signal.aborted) newest = await loadFrame(frames.pop()!);
    if (signal.aborted) return;
    if (!newest) throw new Error('Satellite: no pictures');
    $('#sat').innerHTML = `<b>Getting the satellite pictures.</b><span>White is high cloud. At night, blue is low cloud and the yellow dots are towns. <a href="${link}" target="_blank" rel="noopener">${credit}</a></span>`;
    showFrame(newest);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const loop = [...(await Promise.all(frames.map(loadFrame))), newest].filter((f) => !!f);
    if (signal.aborted) return;
    let i = 0;
    const step = () => {
      if (signal.aborted) return;
      const last = i === loop.length - 1;
      showFrame(loop[i]);
      i = last ? 0 : i + 1;
      setTimeout(step, last ? 2500 : 450);
    };
    step();
  } catch (err) {
    if (signal.aborted) return;
    console.warn(err);
    $('#sat').textContent = 'The satellite pictures could not be loaded. Try again in a few minutes.';
  }
}

function show(v: typeof view) {
  if (v !== 'map' && live) stopLive();
  view = v;
  for (const id of ['map', 'skyline', 'garden'] as const) $(`#${id}`).hidden = id !== v;
  document.querySelectorAll<HTMLElement>('[data-view]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.view === v)));
  $('.maptools').hidden = v !== 'map';
  $('.gardentools').hidden = v !== 'garden';
  if (v !== 'map') { setTool('move'); $('#editor').hidden = true; } else map.resize();
  tick();
}

function setTool(t: Tool) {
  if (live && t !== 'move') stopLive();
  map.setTool(t);
  document.querySelectorAll<HTMLElement>('[data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === t));
  const hint = { move: '', tree: 'Click the map where the tree stands.', building: 'Click the map where the building stands.', clear: 'Click something that is no longer there.' }[t];
  $('#hint').textContent = hint;
  $('#hint').hidden = !hint;
  if (hint) $('#editor').hidden = true;
}

function openEditor(id: string | null) {
  editing = id;
  const e = saved.edits.find((x) => x.id === id);
  $('#editor').hidden = !e;
  map.setEdits(saved.edits, editing);
  if (!e) return;
  $('#editName').textContent = { tree: 'Your tree', building: 'Your building', clear: 'Cleared area' }[e.type];
  $('#editHeightRow').hidden = e.type === 'clear';
  $<HTMLInputElement>('#editHeight').value = String(e.height);
  $<HTMLInputElement>('#editRadius').value = String(e.radius);
  $('#editHeightOut').textContent = `${e.height} m`;
  $('#editRadiusOut').textContent = `${e.radius * 2} m`;
}

// ---------- controls ----------

const input = $<HTMLInputElement>('#q');
const fail = (message: string) => { $('#findError').textContent = message; $('#findError').hidden = !message; };

/** An address points at the house, so ask for the spot in the garden. */
async function askForSpot(p: LatLon, name: string) {
  placed = false;
  show('map');
  const job = setSite(p, name, true);
  $('#hint').textContent = 'Now click the exact spot where your tripod stands.';
  $('#hint').hidden = false;
  await job;
}
addressBox({ form: $<HTMLFormElement>('#search'), input, list: $('#places'), error: $('#findError') }, () => map.centre(), (p) => void askForSpot(p, p.name.split(', ').slice(0, 2).join(', ')));
$('#locate').addEventListener('click', async () => {
  fail('');
  try { await askForSpot(await locate(), 'Near you'); } catch (err) { fail((err as Error).message); }
});
$('#example').addEventListener('click', () => { placed = true; void setSite({ lat: 51.47643, lon: -0.00098 }, 'Royal Observatory, Greenwich', true); });
$('#change').addEventListener('click', () => {
  if ($('.find').classList.toggle('again')) { input.value = ''; fail(''); input.focus(); }
});

const newDate = () => { if (surface) void refreshClouds(surface.site); void replan(); };
$('#date').addEventListener('change', newDate);
const shiftDate = (days: number) => {
  const el = $<HTMLInputElement>('#date');
  el.value = new Date(Date.parse(`${el.value}T12:00:00Z`) + days * 864e5).toISOString().slice(0, 10);
  newDate();
};
$('#prev').addEventListener('click', () => shiftDate(-1));
$('#next').addEventListener('click', () => shiftDate(1));

const showLimits = () => {
  $('#rigText').textContent = `${$<HTMLSelectElement>('#sensor').selectedOptions[0]?.text.split(' (')[0] ?? ''}, ${saved.focal} mm`;
  $('#minAltOut').textContent = `${saved.minAlt}°`; $('#marginOut').textContent = `${saved.margin}°`; };
for (const id of ['sensor', 'focal', 'minAlt', 'margin'] as const) {
  const el = $<HTMLInputElement>(`#${id}`);
  el.value = String(saved[id]);
  el.addEventListener('input', () => {
    if (id === 'sensor') saved.sensor = el.value;
    else if (el.checkValidity() && el.value) saved[id] = Number(el.value);
    showLimits();
    resurface();
  });
}
showLimits();
$('#export').addEventListener('click', () => {
  if (!horizon) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([toHorizonFile(horizon)], { type: 'text/plain' }));
  a.download = 'clearpatch.hrz';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

$('.filters').addEventListener('click', (e) => {
  const kind = (e.target as HTMLElement).dataset.kind;
  if (!kind) return;
  saved.kind = kind;
  save();
  limit = PAGE;
  if (!shown().some((p) => p.target.id === selected)) selected = shown()[0]?.target.id ?? null;
  drawList();
  tick();
});
$('#sort').addEventListener('change', (e) => { sort = (e.target as HTMLSelectElement).value; drawList(); });
$('#list').addEventListener('click', (e) => {
  const el = e.target as HTMLElement;
  if (el.closest('[data-garden]')) return show('garden');
  if (el.closest('[data-more]')) { limit += PAGE; return drawList(); }
  const id = el.closest<HTMLElement>('[data-id]')?.dataset.id;
  if (id) {
    expanded = id === selected ? !expanded : true;
    select(id);
    document.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
  }
});

document.querySelectorAll<HTMLElement>('[data-view]').forEach((b) => b.addEventListener('click', () => show(b.dataset.view as typeof view)));
document.querySelectorAll<HTMLElement>('[data-tool]').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool as Tool)));
const toggle = (sel: string, fn: (on: boolean) => void) => $(sel).addEventListener('click', () => {
  const on = $(sel).getAttribute('aria-pressed') !== 'true';
  $(sel).setAttribute('aria-pressed', String(on));
  fn(on);
});
$('#live').addEventListener('click', () => { if (live) stopLive(); else void startLive(); });
toggle('#heights', (on) => { heightsOn = on; if (surface) map.setSurface(surface, on); });
// Keep the target you are looking at, even if it would now rank differently.
toggle('#clouds', (on) => { cloudsOn = on; chosen = true; void replan(); });
toggle('#red', (on) => { $('#redlight').hidden = !on; });
toggle('#daylight', (on) => void openGarden().then((g) => g.setDaylight(on)));
$('#wide').addEventListener('click', () => void openGarden().then((g) => g.lookWide()));
$('#close').addEventListener('click', () => void openGarden().then((g) => g.zoomToFrame()));

for (const [id, key] of [['#editHeight', 'height'], ['#editRadius', 'radius']] as const) {
  $(id).addEventListener('input', () => {
    const e = saved.edits.find((x) => x.id === editing);
    if (!e) return;
    e[key] = Number($<HTMLInputElement>(id).value);
    openEditor(e.id);
    resurface();
  });
}
$('#editDone').addEventListener('click', () => openEditor(null));
$('#editDelete').addEventListener('click', () => { saved.edits = saved.edits.filter((e) => e.id !== editing); openEditor(null); resurface(); });

let playing = 0;
const stop = () => { cancelAnimationFrame(playing); playing = 0; $('#play').textContent = 'Play'; };
$('#time').addEventListener('input', () => { stop(); time = Number($<HTMLInputElement>('#time').value); tick(); });
$('#play').addEventListener('click', () => {
  if (playing) return stop();
  if (!night) return;
  if (time >= +night.end - 60e3) time = +night.start;
  $('#play').textContent = 'Pause';
  let last = performance.now();
  const step = (now: number) => {
    // The whole night takes about 40 seconds.
    time += ((+night!.end - +night!.start) * (now - last)) / 40e3;
    last = now;
    if (time >= +night!.end) { time = +night!.end; tick(); return stop(); }
    tick();
    playing = requestAnimationFrame(step);
  };
  playing = requestAnimationFrame(step);
});

$('#shops').innerHTML = `<b>${SHOP_LABEL}</b> ${(Object.keys(PRODUCTS) as (keyof typeof PRODUCTS)[]).map((k) => shopLink(k)).join('')}`;
$('#shopNote').textContent = SHOP_NOTE;
$('#shops').hidden = $('#shopNote').hidden = !AFFILIATE_LINK;
$('#donate').hidden = !DONATE_URL;
$<HTMLAnchorElement>('#donate').href = DONATE_URL;

window.addEventListener('resize', () => { if (night) drawList(); });

show('map');
setTool('move');
if (saved.site) void setSite(saved.site, saved.name, true);
countVisit();
