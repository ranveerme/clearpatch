/**
 * Environment Agency LIDAR for England: 1 m laser-scanned heights.
 * The surface layer includes roofs and treetops; the terrain layer is bare ground.
 */
import { wgs84ToBng } from '../geo/osgb';
import type { LatLon } from '../geo/local';
import { gridFromBuffer, sampleGrid, type Sampler } from './raster';

const BASE = 'https://environment.data.gov.uk/spatialdata/';
const LAYERS = {
  surface: ['lidar-composite-digital-surface-model-first-return-dsm-1m', 'df4e3ec3-315e-48aa-aaaf-b5ae74d7b2bb__Lidar_Composite_Elevation_FZ_DSM_1m'],
  ground: ['lidar-composite-digital-terrain-model-dtm-1m', '13787b9a-26a4-4775-8523-806d13af58fc__Lidar_Composite_Elevation_DTM_1m'],
  vegetation: ['vegetation-object-model', 'ecae3bef-1e1d-4051-887b-9dc613c928ec__Vegetation_Object_Model_Elevation_2022'],
} as const;

async function layer(key: keyof typeof LAYERS, e: number, n: number, radius: number, signal?: AbortSignal): Promise<Sampler> {
  const [service, id] = LAYERS[key];
  const r = Math.ceil(radius) + 6;
  const [e0, n0] = [Math.round(e), Math.round(n)];
  const url = `${BASE}${service}/wcs?service=WCS&version=2.0.1&request=GetCoverage&coverageId=${id}`
    + `&format=image/tiff&subset=E(${e0 - r},${e0 + r})&subset=N(${n0 - r},${n0 + r})`;
  const res = await fetch(url, { signal });
  if (!res.ok || !(res.headers.get('content-type') ?? '').includes('tiff')) throw new Error(`LIDAR ${key}: no coverage`);
  const grid = await gridFromBuffer(await res.arrayBuffer());
  return (p) => {
    const g = wgs84ToBng(p);
    return g && sampleGrid(grid, g.e, g.n);
  };
}

export interface Lidar { surface: Sampler; ground: Sampler; vegetation: Sampler | null }

/** Null when the spot has no LIDAR, for example outside England. */
export async function fetchLidar(site: LatLon, radius: number, signal?: AbortSignal): Promise<Lidar | null> {
  const g = wgs84ToBng(site);
  if (!g) return null;
  try {
    const [surface, ground, vegetation] = await Promise.all([
      layer('surface', g.e, g.n, radius, signal),
      layer('ground', g.e, g.n, radius, signal),
      layer('vegetation', g.e, g.n, radius, signal).catch(() => null),
    ]);
    return surface(site) === null || ground(site) === null ? null : { surface, ground, vegetation };
  } catch (err) {
    if (signal?.aborted) throw err;
    return null;
  }
}
