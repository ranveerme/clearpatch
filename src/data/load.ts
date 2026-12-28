import type { LatLon } from '../geo/local';
import { RADIUS, type Sources } from '../scene/surface';
import { BINS, TELESCOPE_HEIGHT } from '../scene/horizon';
import { fetchCanopy } from './canopy';
import { fetchLidar } from './lidar';
import { fetchOsm } from './osm';
import { fetchTerrain, terrainHorizon } from './terrain';

/** You can nudge the tripod this far before the surroundings are fetched again. */
export const SLACK = 25;

export interface Loaded {
  site: LatLon;
  sources: Sources;
  hills: Float32Array | null;
  quality: 'scan' | 'trees' | 'map' | 'none';
  problems: string[];
}

export async function loadSurroundings(site: LatLon, signal: AbortSignal): Promise<Loaded> {
  const r = RADIUS + SLACK;
  const problems: string[] = [];
  const optional = <T>(p: Promise<T>, message: string) => p.catch((err) => {
    if (signal.aborted) throw err;
    problems.push(message);
    return null;
  });
  const [heights, osm, terrain] = await Promise.all([
    fetchLidar(site, r, signal).then(async (lidar) => ({
      lidar,
      canopy: lidar ? null : await optional(fetchCanopy(site, r, signal), 'The tree-height map could not be reached, so trees may be missing.'),
    })),
    optional(fetchOsm(site, r, signal), 'OpenStreetMap could not be reached, so building outlines may be missing.'),
    optional(fetchTerrain(site, signal), 'Distant hills could not be loaded.'),
  ]);
  return {
    site, problems,
    sources: { ...heights.lidar, canopy: heights.canopy, osm },
    hills: terrain && terrainHorizon(site, terrain, BINS, TELESCOPE_HEIGHT),
    quality: heights.lidar ? 'scan' : heights.canopy ? 'trees' : osm ? 'map' : 'none',
  };
}
