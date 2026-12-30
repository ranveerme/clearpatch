// Builds public/data/borders.json: coastlines and borders for the cloud map, from Natural Earth (public domain).
// Run with `npm run data`. The output is committed, so app users never need this.
import { writeFile } from 'node:fs/promises';

const res = await fetch('https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-50m.json');
if (!res.ok) throw new Error(`${res.status} for the borders`);
const { arcs, transform: { scale, translate } } = await res.json();
const round = (v) => Math.round(v * 100) / 100;

// Each arc is one shared edge, stored as steps from the point before. Lines come out as [lat, lon, lat, lon, ...].
const lines = arcs.map((arc) => {
  let x = 0, y = 0, i = 0;
  const line = [];
  for (const [dx, dy] of arc) {
    x += dx; y += dy;
    const lat = round(y * scale[1] + translate[1]), lon = round(x * scale[0] + translate[0]);
    // Points closer than about 4 km apart can't be told apart on this map. Keep both ends, so lines still join up.
    const end = ++i === arc.length;
    if (!line.length || end || Math.hypot(line.at(-2) - lat, (line.at(-1) - lon) * Math.cos(lat * Math.PI / 180)) > 0.04) line.push(lat, lon);
  }
  return line;
}).filter((l) => {
  if (l.length < 4) return false;
  const lat = l.filter((_, i) => i % 2 === 0), lon = l.filter((_, i) => i % 2);
  // Leave out specks, and the edge of the map where Natural Earth cuts Russia and Antarctica in two.
  const wide = Math.max(...lon) - Math.min(...lon), tall = Math.max(...lat) - Math.min(...lat);
  return wide + tall > 0.15 && !(wide === 0 && Math.abs(lon[0]) === 180) && Math.max(...lat) > -84;
});
await writeFile('public/data/borders.json', JSON.stringify(lines));
console.log(`${lines.length} lines`);
