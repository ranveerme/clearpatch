/**
 * Address search. Esri knows far more house numbers than OpenStreetMap, so it goes first.
 * Its results may be shown but not stored, so callers only ever save a spot the user placed.
 */
import type { LatLon } from '../geo/local';

export interface Place extends LatLon { name: string }
/** `at` is set when the position is already known; otherwise `key` looks it up. */
export interface Suggestion { text: string; key?: string; at?: LatLon }

const ESRI = 'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/';
const TOKEN: string = import.meta.env?.VITE_ESRI_TOKEN ?? '';

async function esri<T>(op: string, params: Record<string, string>, signal?: AbortSignal): Promise<T> {
  const q = new URLSearchParams({ f: 'json', ...params, ...(TOKEN && { token: TOKEN }) });
  const res = await fetch(`${ESRI}${op}?${q}`, { signal });
  const body = await res.json();
  // This service reports failures inside a normal reply.
  if (!res.ok || body.error) throw new Error('Address search failed');
  return body;
}

/** Drops the trailing country code: "…, YO31 0UT, GBR" becomes "…, YO31 0UT". */
export const tidy = (s: string) => s.replace(/,\s*[A-Z]{3}$/, '');

export function parseCoordinates(q: string): LatLon | null {
  const m = /^\s*(-?\d+(?:\.\d+)?)[,\s]+(-?\d+(?:\.\d+)?)\s*$/.exec(q);
  return m && Math.abs(+m[1]) <= 90 && Math.abs(+m[2]) <= 180 ? { lat: +m[1], lon: +m[2] } : null;
}

interface PhotonFeature {
  geometry: { coordinates: [number, number] };
  properties: Partial<Record<'name' | 'housenumber' | 'street' | 'district' | 'city' | 'postcode' | 'country', string>>;
}

async function photon(q: string, near: LatLon, signal?: AbortSignal): Promise<Suggestion[]> {
  const p = new URLSearchParams({ q, limit: '5', lat: near.lat.toFixed(1), lon: near.lon.toFixed(1) });
  const res = await fetch(`https://photon.komoot.io/api/?${p}`, { signal });
  if (!res.ok) throw new Error('Address search failed');
  return ((await res.json()).features as PhotonFeature[]).map(({ geometry, properties: a }) => ({
    text: [a.name, [a.housenumber, a.street].filter(Boolean).join(' '), a.district, a.city, a.postcode, a.country].filter(Boolean).join(', '),
    at: { lat: geometry.coordinates[1], lon: geometry.coordinates[0] },
  }));
}

/** Matches for what has been typed so far, nearest to `near` first. */
export async function suggest(q: string, near: LatLon, signal?: AbortSignal): Promise<Suggestion[]> {
  const at = parseCoordinates(q);
  if (at) return [{ text: q.trim(), at }];
  try {
    const r = await esri<{ suggestions: { text: string; magicKey: string; isCollection: boolean }[] }>('suggest', {
      text: q, maxSuggestions: '6', category: 'Address,Postal,Populated Place', location: `${near.lon.toFixed(1)},${near.lat.toFixed(1)}`,
    }, signal);
    return r.suggestions.filter((s) => !s.isCollection).map((s) => ({ text: tidy(s.text), key: s.magicKey }));
  } catch (err) {
    if (signal?.aborted) throw err;
    return photon(q, near, signal);
  }
}

export async function resolve(s: Suggestion): Promise<Place | null> {
  if (s.at) return { ...s.at, name: s.text };
  const r = await esri<{ candidates: { address: string; location: { x: number; y: number } }[] }>('findAddressCandidates', {
    singleLine: s.text, maxLocations: '1', forStorage: 'false', ...(s.key && { magicKey: s.key }),
  });
  const c = r.candidates[0];
  return c ? { lat: c.location.y, lon: c.location.x, name: tidy(c.address) } : null;
}

export function locate(): Promise<LatLon & { accuracy: number }> {
  return new Promise((ok, no) => {
    if (!navigator.geolocation) return no(new Error('This browser cannot share its location. Type your address instead.'));
    navigator.geolocation.getCurrentPosition(
      (p) => ok({ lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy }),
      (e) => no(new Error(e.code === e.PERMISSION_DENIED
        ? 'Location is turned off for this page. Type your address instead.'
        : 'Your location could not be found. Type your address instead.')),
      { enableHighAccuracy: true, timeout: 15000 },
    );
  });
}
