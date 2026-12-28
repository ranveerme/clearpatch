import type { LatLon } from '../geo/local';

export interface Place extends LatLon { name: string }

export async function searchPlace(q: string): Promise<Place[]> {
  const pair = /^\s*(-?\d+(?:\.\d+)?)[,\s]+(-?\d+(?:\.\d+)?)\s*$/.exec(q);
  if (pair && Math.abs(+pair[1]) <= 90 && Math.abs(+pair[2]) <= 180) return [{ lat: +pair[1], lon: +pair[2], name: q.trim() }];
  const res = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=${encodeURIComponent(q)}`);
  if (!res.ok) throw new Error('Place search is unavailable');
  const rows: { lat: string; lon: string; display_name: string }[] = await res.json();
  return rows.map((r) => ({ lat: +r.lat, lon: +r.lon, name: r.display_name }));
}

export function locate(): Promise<LatLon & { accuracy: number }> {
  return new Promise((ok, no) => {
    if (!navigator.geolocation) return no(new Error('This browser cannot share its location. Search for your address instead.'));
    navigator.geolocation.getCurrentPosition(
      (p) => ok({ lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy }),
      (e) => no(new Error(e.code === e.PERMISSION_DENIED
        ? 'Location is turned off for this page. Search for your address instead.'
        : 'Your location could not be found. Search for your address instead.')),
      { enableHighAccuracy: true, timeout: 15000 },
    );
  });
}
