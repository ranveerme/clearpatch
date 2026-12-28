import '@fontsource-variable/atkinson-hyperlegible-next';
import 'leaflet/dist/leaflet.css';
import './style.css';
import type { LatLon } from './geo/local';
import { LocalFrame } from './geo/local';
import { locate, searchPlace, type Place } from './data/geocode';
import { loadSurroundings, SLACK, type Loaded } from './data/load';
import { buildSurface, cell, type Edit, type Surface } from './scene/surface';
import { computeHorizon, openSky, toHorizonFile, type Horizon } from './scene/horizon';
import { computeNight, tonight, zoneOf, type Night } from './sky/night';
import { planNight, type Plan, type Target } from './sky/planner';
import { clock, esc } from './ui/format';
import { renderList } from './ui/list';
import { MapView, type Tool } from './ui/map';
import { SkylineView } from './ui/skyline';
import type { Constellations, GardenView, Star } from './ui/garden';

const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const KEY = 'clearpatch';

const saved = {
  site: null as LatLon | null, name: '', edits: [] as Edit[],
  sensor: '23.5x15.6', focal: 400, minAlt: 20, margin: 2, kind: 'galaxy',
};
// Everything stays in this browser. Nothing about you is sent to a Clearpatch server, because there isn't one.
try { Object.assign(saved, JSON.parse(localStorage.getItem(KEY) ?? '{}')); } catch { /* start fresh */ }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* private window */ } };

const json = async <T>(file: string): Promise<T> => (await fetch(`${import.meta.env.BASE_URL}data/${file}`)).json();
const targets = json<Target[]>('targets.json');

let loaded: Loaded | null = null;
let surface: Surface | null = null;
let horizon: Horizon | null = null;
let night: Night | null = null;
let plans: Plan[] = [];
let selected: string | null = null;
let time = 0;
let limit = 30;
let view: 'map' | 'skyline' | 'garden' = 'map';
let sort = 'best';
let editing: string | null = null;
let heightsOn = true;
let loading: AbortController | null = null;
let garden: Promise<GardenView> | null = null;

const map = new MapView($('#map'), {
  onPlace: (p) => { if (saved.site) void setSite(p, saved.name, false); },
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

// ---------- the pipeline: place, surroundings, skyline, night, plan ----------

async function setSite(p: LatLon, name: string, recentre: boolean) {
  saved.site = p;
  saved.name = name;
  save();
  $('#app').dataset.stage = 'ready';
  $('.find').classList.remove('again');
  $('#placeName').textContent = name;
  map.resize();
  map.setSite(p, recentre);

  const move = loaded && new LocalFrame(loaded.site).toLocal(p);
  if (move && Math.hypot(move.x, move.y) < SLACK) return resurface();

  loading?.abort();
  const job = (loading = new AbortController());
  if (!move || Math.hypot(move.x, move.y) > 1000) { night = null; $<HTMLInputElement>('#date').value = tonight(zoneOf(p)); }
  loaded = surface = horizon = null;
  plans = [];
  selected = null;
  $('#list').innerHTML = '';
  $('#count').textContent = '';
  status('Measuring the trees and buildings around you', true);
  try {
    const got = await loadSurroundings(p, job.signal);
    if (loading !== job) return;
    loaded = got;
    resurface();
  } catch (err) {
    if (job.signal.aborted) return;
    console.error(err);
    status('Your surroundings could not be loaded. Check your connection, then choose your place again.');
  }
}

function status(text: string, busy = false, warnings: string[] = []) {
  const el = $('#status');
  el.classList.toggle('busy', busy);
  el.innerHTML = esc(text) + warnings.map((w) => `<span class="warn">${esc(w)}</span>`).join('');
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
  const warnings = [...loaded.problems];
  if (surface.height[cell(0, 0)] > 2) warnings.push('Your tripod is under a tree or on a roof. Drag it to the exact spot.');
  status(`${Math.round(openSky(horizon, saved.minAlt) * 100)}% of the sky above ${saved.minAlt}° is open here. ${source}`, false, warnings);
  map.setSurface(surface, heightsOn);
  map.setEdits(saved.edits, editing);
  if (garden) void garden.then((g) => surface && g.setSurroundings(surface, loaded?.hills ?? null));
  void replan();
}

async function replan() {
  const all = await targets;
  if (!surface || !horizon) return;
  const date = $<HTMLInputElement>('#date').value || tonight(zoneOf(surface.site));
  $<HTMLInputElement>('#date').value = date;
  night = computeNight(surface.site, date);
  plans = planNight(all, night, horizon, { minAlt: saved.minAlt, margin: saved.margin, rig: rig() });

  const slider = $<HTMLInputElement>('#time');
  slider.min = String(night.start.getTime());
  slider.max = String(night.end.getTime());
  slider.step = String(60e3);
  if (!current()) selected = shown()[0]?.target.id ?? null;
  if (time < +slider.min || time > +slider.max) {
    const now = Date.now();
    time = now > +slider.min && now < +slider.max ? now : (current()?.best.from.t ?? +(night.dark?.from ?? night.start));
  }
  $('#nightText').textContent = describeNight(night);
  drawList();
  tick();
}

function describeNight(n: Night): string {
  const at = (d: Date) => clock(d, n.zone);
  const lit = Math.round(n.moon.illuminated * 100);
  const dark = !n.dark ? 'It never gets dark enough for this tonight.'
    : n.darkness === 'full' ? `Properly dark from ${at(n.dark.from)} to ${at(n.dark.to)}.`
    : `It never gets fully dark at this time of year. The darkest part is ${at(n.dark.from)} to ${at(n.dark.to)}.`;
  const during = (d: Date | null) => d && d > n.start && d < n.end;
  const moon = lit < 3 ? 'New Moon, so no moonlight.'
    : `The Moon is ${lit}% lit${during(n.moon.rise) ? `, rises at ${at(n.moon.rise!)}` : ''}${during(n.moon.set) ? `${during(n.moon.rise) ? ' and' : ','} sets at ${at(n.moon.set!)}` : ''}.`;
  return `${dark} ${moon}`;
}

// ---------- drawing ----------

function drawList() {
  if (!night) return;
  const p = shown();
  document.querySelectorAll<HTMLElement>('[data-kind]').forEach((b) => { b.classList.toggle('on', b.dataset.kind === saved.kind); b.setAttribute('aria-pressed', String(b.dataset.kind === saved.kind)); });
  $('#count').textContent = p.length ? `${p.length} clear your skyline` : '';
  if (p.length) renderList($('#list'), p, selected, night, rig(), limit);
  else $('#list').innerHTML = `<li class="empty">${night.dark ? 'Nothing of this type clears your skyline for 30 minutes. Try another type, another night, or move the tripod on the map.' : 'There is no darkness on this date. Try a night nearer winter.'}</li>`;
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
  const plan = current();
  const now = plan?.path.reduce((a, b) => (Math.abs(b.t - time) < Math.abs(a.t - time) ? b : a)) ?? null;
  map.setSight(surface, plan, now);
  if (view === 'skyline') skyline.set(horizon, plan, now, night.zone, saved.minAlt, surface.site.lat < 0);
  if (view === 'garden') {
    const ctx = { night, horizon, plans: shown(), selected: plan, time, rig: rig() };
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

function select(id: string | null) {
  selected = id;
  const p = current();
  if (p && (time < p.best.from.t || time > p.best.to.t)) time = p.best.from.t;
  drawList();
  tick();
}

function show(v: typeof view) {
  view = v;
  for (const id of ['map', 'skyline', 'garden'] as const) $(`#${id}`).hidden = id !== v;
  document.querySelectorAll<HTMLElement>('[data-view]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.view === v)));
  $('.maptools').hidden = v !== 'map';
  $('.gardentools').hidden = v !== 'garden';
  if (v !== 'map') { setTool('move'); $('#editor').hidden = true; } else map.resize();
  tick();
}

function setTool(t: Tool) {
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

const fail = (message: string) => { $('#findError').textContent = message; $('#findError').hidden = !message; };
const shortName = (p: Place) => p.name.split(',').slice(0, 2).join(',');

$('#search').addEventListener('submit', async (e) => {
  e.preventDefault();
  fail('');
  try {
    const found = await searchPlace($<HTMLInputElement>('#q').value);
    if (!found.length) return fail('No match. Try a postcode, or a street and town.');
    if (found.length === 1) return void setSite(found[0], shortName(found[0]), true);
    const ul = $('#places');
    ul.hidden = false;
    ul.innerHTML = found.map((p, i) => `<li><button data-i="${i}">${esc(p.name)}</button></li>`).join('');
    ul.onclick = (ev) => {
      const i = (ev.target as HTMLElement).closest<HTMLElement>('[data-i]')?.dataset.i;
      if (i) { ul.hidden = true; void setSite(found[+i], shortName(found[+i]), true); }
    };
  } catch { fail('Place search is not responding. Try again in a minute, or type coordinates such as 51.4769, -0.0005.'); }
});
$('#locate').addEventListener('click', async () => {
  fail('');
  try { await setSite(await locate(), 'My location', true); } catch (err) { fail((err as Error).message); }
});
$('#example').addEventListener('click', () => void setSite({ lat: 51.47643, lon: -0.00098 }, 'Royal Observatory, Greenwich', true));
$('#change').addEventListener('click', () => { $('.find').classList.toggle('again'); $('#q').focus(); });

$('#date').addEventListener('change', () => void replan());
const shiftDate = (days: number) => {
  const el = $<HTMLInputElement>('#date');
  el.value = new Date(Date.parse(`${el.value}T12:00:00Z`) + days * 864e5).toISOString().slice(0, 10);
  void replan();
};
$('#prev').addEventListener('click', () => shiftDate(-1));
$('#next').addEventListener('click', () => shiftDate(1));

const showLimits = () => { $('#minAltOut').textContent = `${saved.minAlt}°`; $('#marginOut').textContent = `${saved.margin}°`; };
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
  limit = 30;
  if (!shown().some((p) => p.target.id === selected)) selected = shown()[0]?.target.id ?? null;
  drawList();
  tick();
});
$('#sort').addEventListener('change', (e) => { sort = (e.target as HTMLSelectElement).value; drawList(); });
$('#list').addEventListener('click', (e) => {
  const el = e.target as HTMLElement;
  if (el.closest('[data-garden]')) return show('garden');
  if (el.closest('[data-more]')) { limit += 30; return drawList(); }
  const id = el.closest<HTMLElement>('[data-id]')?.dataset.id;
  if (id) {
    select(id === selected ? null : id);
    if (selected) document.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
  }
});

document.querySelectorAll<HTMLElement>('[data-view]').forEach((b) => b.addEventListener('click', () => show(b.dataset.view as typeof view)));
document.querySelectorAll<HTMLElement>('[data-tool]').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool as Tool)));
const toggle = (sel: string, fn: (on: boolean) => void) => $(sel).addEventListener('click', () => {
  const on = $(sel).getAttribute('aria-pressed') !== 'true';
  $(sel).setAttribute('aria-pressed', String(on));
  fn(on);
});
toggle('#heights', (on) => { heightsOn = on; if (surface) map.setSurface(surface, on); });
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

show('map');
setTool('move');
if (saved.site) void setSite(saved.site, saved.name, true);
