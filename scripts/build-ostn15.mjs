// Condenses Ordnance Survey's OSTN15 shift grid (3 MB) to a coarse grid (~20 KB).
// Shifts vary smoothly, so a 0.1° grid keeps us within about a metre, and usually far closer.
import { writeFile } from 'node:fs/promises';
import { fromArrayBuffer } from 'geotiff';

const URL_ = 'https://cdn.proj.org/uk_os_OSTN15_NTv2_OSGBtoETRS.tif';
const buf = await (await fetch(URL_)).arrayBuffer();
const img = await (await fromArrayBuffer(buf)).getImage();
const [west, south, east, north] = img.getBoundingBox();
const [resX, resY] = img.getResolution();
const w = img.getWidth(), h = img.getHeight();
const bands = await img.readRasters();
const meta = [];
for (let i = 0; i < 2; i++) meta.push(await img.getGDALMetadata(i));
console.log({ west, south, east, north, resX, resY, w, h, meta });

const lat0 = 49.8, lon0 = -6.5, step = 0.1, nLat = 61, nLon = 85;
const at = (band, lat, lon) => {
  // Grid nodes sit at pixel centres.
  const x = Math.min(w - 1, Math.max(0, Math.round((lon - west) / resX - 0.5)));
  const y = Math.min(h - 1, Math.max(0, Math.round((north - lat) / Math.abs(resY) - 0.5)));
  return bands[band][y * w + x];
};
const dLat = [], dLon = [];
for (let i = 0; i < nLat; i++) for (let j = 0; j < nLon; j++) {
  dLat.push(Number(at(0, lat0 + i * step, lon0 + j * step).toFixed(3)));
  dLon.push(Number(at(1, lat0 + i * step, lon0 + j * step).toFixed(3)));
}
await writeFile('src/geo/ostn15.json', JSON.stringify({ lat0, lon0, step, nLat, nLon, dLat, dLon }));
