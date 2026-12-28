// Builds public/data/{targets,stars,lines}.json from open catalogues.
// Run with `npm run data`. The outputs are committed, so app users never need this.
import { writeFile, mkdir } from 'node:fs/promises';

const NGC = 'https://raw.githubusercontent.com/mattiaverga/OpenNGC/master/database_files/';
const CEL = 'https://raw.githubusercontent.com/ofrohn/d3-celestial/master/data/';

const get = async (url) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} for ${url}`);
  return r;
};

const KIND = {
  G: 'galaxy', GPair: 'galaxy', GTrpl: 'galaxy', GGroup: 'galaxy',
  HII: 'nebula', EmN: 'nebula', Neb: 'nebula', RfN: 'nebula', SNR: 'nebula', DrkN: 'nebula',
  PN: 'planetary',
  OCl: 'cluster', GCl: 'cluster', 'Cl+N': 'nebula', '*Ass': 'cluster',
};
const LABEL = {
  G: 'Galaxy', GPair: 'Galaxy pair', GTrpl: 'Galaxy trio', GGroup: 'Galaxy group',
  HII: 'Glowing gas cloud', EmN: 'Glowing gas cloud', Neb: 'Nebula', RfN: 'Reflection nebula',
  SNR: 'Supernova remnant', DrkN: 'Dark nebula', PN: 'Planetary nebula',
  OCl: 'Open star cluster', GCl: 'Globular star cluster', 'Cl+N': 'Nebula and star cluster', '*Ass': 'Star group',
};

// Large nebulae are listed in OpenNGC under one bright patch, or with no common name.
// These entries fix the name and the full extent (arcminutes) that you would frame.
const PATCH = {
  IC1396: { name: "Elephant's Trunk Nebula", maj: 170, min: 140 },
  IC1805: { name: 'Heart Nebula' },
  IC1848: { name: 'Soul Nebula' },
  NGC2237: { name: 'Rosette Nebula' },
  NGC6960: { name: 'Western Veil Nebula', maj: 70, min: 6 },
  NGC6992: { name: 'Eastern Veil Nebula', maj: 60, min: 8 },
  B033: { name: 'Horsehead Nebula', maj: 60, min: 40 },
  NGC1499: { name: 'California Nebula' },
  NGC0869: { name: 'Double Cluster', maj: 60, min: 30 },
  NGC4038: { name: 'Antennae Galaxies' },
};
const SKIP = new Set(['NGC0884', 'IC0434', 'C014', 'NGC2238', 'NGC2239', 'NGC2246', 'M102', 'M040', 'C099', 'NGC4039']);

const num = (s) => (s === '' || s === undefined ? null : Number(s));
const hms = (s) => { const [h, m, x] = s.split(':').map(Number); return (h + m / 60 + x / 3600) * 15; };
const dms = (s) => {
  const [d, m, x] = s.replace(/^[+-]/, '').split(':').map(Number);
  return (s.startsWith('-') ? -1 : 1) * (d + m / 60 + x / 3600);
};
const round = (x, n) => (x === null ? null : Number(x.toFixed(n)));

const rows = [];
for (const file of ['NGC.csv', 'addendum.csv']) {
  const [head, ...lines] = (await (await get(NGC + file)).text()).trim().split('\n');
  const cols = head.split(';');
  for (const line of lines) {
    const cells = line.split(';');
    rows.push(Object.fromEntries(cols.map((c, i) => [c, cells[i] ?? ''])));
  }
}

const targets = [];
for (const r of rows) {
  const kind = KIND[r.Type];
  if (!kind || !r.RA || SKIP.has(r.Name)) continue;
  const patch = PATCH[r.Name] ?? {};
  const maj = patch.maj ?? num(r.MajAx);
  const min = patch.min ?? num(r.MinAx) ?? maj;
  const mag = num(r['V-Mag']) ?? num(r['B-Mag']);
  const messier = r.M ? Number(r.M) : null;
  const caldwell = /\bC (\d{3})\b/.exec(r.Identifiers)?.[1] ?? /^C(\d{3})$/.exec(r.Name)?.[1];
  const common = patch.name ?? r['Common names'].split(',')[0].trim();
  const famous = messier !== null || !!caldwell || !!PATCH[r.Name];
  if (!maj) continue;

  const keep =
    famous ||
    (kind === 'galaxy' && ((mag !== null && mag <= 11.5 && maj >= 3) || (common && maj >= 2 && (mag ?? 99) <= 13))) ||
    (kind === 'nebula' && maj >= 8 && (common || (mag ?? 99) <= 9)) ||
    (kind === 'planetary' && maj >= 0.8 && (mag ?? 99) <= 12.5) ||
    (kind === 'cluster' && mag !== null && mag <= 7.5 && maj >= 8);
  if (!keep) continue;

  const pretty = r.Name.replace(/^(NGC|IC)0*(\d+)/, '$1 $2').replace(/^B0*(\d+)/, 'Barnard $1')
    .replace(/^C0*(\d+)$/, 'Caldwell $1').replace(/^Mel0*(\d+)/, 'Melotte $1');
  const code = messier ? `M${messier}` : pretty;
  // Mean surface brightness in mag/arcsec²: catalogue value, else magnitude spread over the ellipse.
  const sb = kind === 'galaxy' || kind === 'planetary'
    ? num(r.SurfBr) ?? (mag !== null ? mag + 2.5 * Math.log10((Math.PI / 4) * maj * min * 3600) : null)
    : null;
  targets.push({
    id: r.Name, code, name: common || null, kind, type: LABEL[r.Type],
    ra: round(hms(r.RA), 4), dec: round(dms(r.Dec), 4),
    maj: round(maj, 1), min: round(min, 1), pa: num(r.PosAng), mag: round(mag, 1), sb: round(sb, 1),
    con: r.Const, famous,
  });
}
targets.sort((a, b) => a.ra - b.ra);

const stars = await (await get(CEL + 'stars.6.json')).json();
const names = await (await get(CEL + 'starnames.json')).json();
const lines = await (await get(CEL + 'constellations.lines.json')).json();
const cons = await (await get(CEL + 'constellations.json')).json();
const pos = (x) => round((x + 360) % 360, 3);
const starRows = stars.features.map((f) => {
  const [ra, dec] = f.geometry.coordinates;
  const { mag, bv } = f.properties;
  const row = [pos(ra), round(dec, 3), round(mag, 1), round(Number(bv) || 0.5, 2)];
  const name = names[f.id]?.name;
  if (name && mag < 2.6) row.push(name);
  return row;
});
const lineOut = {
  lines: lines.features.flatMap((f) => f.geometry.coordinates.map((seg) => seg.map(([a, d]) => [pos(a), round(d, 2)]))),
  names: cons.features.map((f) => [f.properties.name, pos(f.geometry.coordinates[0]), round(f.geometry.coordinates[1], 1), Number(f.properties.rank)]),
};

await mkdir('public/data', { recursive: true });
await writeFile('public/data/targets.json', '[\n' + targets.map((t) => JSON.stringify(t)).join(',\n') + '\n]\n');
await writeFile('public/data/stars.json', JSON.stringify(starRows));
await writeFile('public/data/constellations.json', JSON.stringify(lineOut));
const tally = {};
for (const t of targets) tally[t.kind] = (tally[t.kind] ?? 0) + 1;
console.log(`${targets.length} targets`, tally, `${starRows.length} stars`);
