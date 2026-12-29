import L from 'leaflet';
import type { LatLon } from '../geo/local';
import { PHOTO_TILES } from '../data/imagery';
import { Kind, RADIUS, SIZE, type Edit, type Surface } from '../scene/surface';
import type { Plan, Point } from '../sky/planner';
import type { Box } from '../data/satellite';

export type Tool = 'move' | Edit['type'];

export const COLORS = { tree: '#4f9d45', building: '#6f8dea', hill: '#7c8791', target: '#f2b632' };
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

export interface MapEvents {
  onPlace(p: LatLon): void;
  onAdd(type: Edit['type'], p: LatLon): void;
  onSelect(id: string): void;
}

export class MapView {
  private map: L.Map;
  private pin: L.Marker | null = null;
  private overlay: L.ImageOverlay | null = null;
  private photo: L.ImageOverlay | null = null;
  private edits = L.layerGroup();
  private sight = L.layerGroup();
  private tool: Tool = 'move';

  constructor(el: HTMLElement, private ev: MapEvents) {
    this.map = L.map(el, { center: [53.5, -2], zoom: 6, zoomControl: false, maxZoom: 21 });
    L.control.zoom({ position: 'topright' }).addTo(this.map);
    L.tileLayer(PHOTO_TILES, {
      maxNativeZoom: 19, maxZoom: 21,
      attribution: '<a href="https://www.esri.com" target="_blank" rel="noopener">Powered by Esri</a> · Imagery © Esri, Maxar, Earthstar Geographics · Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a> · Contains Environment Agency data © Crown copyright',
    }).addTo(this.map);
    this.map.attributionControl.setPrefix(false);
    // Photo, then heights, then the satellite's clouds, then your target and tripod on top.
    this.map.createPane('heights').style.zIndex = '350';
    this.map.createPane('satellite').style.zIndex = '380';
    this.sight.addTo(this.map);
    this.edits.addTo(this.map);
    this.map.on('click', (e) => {
      if (this.photo) return; // far too zoomed out to place anything
      const p = { lat: e.latlng.lat, lon: e.latlng.lng };
      if (this.tool === 'move') ev.onPlace(p); else ev.onAdd(this.tool, p);
    });
  }

  /** Zooms out to the satellite's view, or back to the garden when `box` is null. */
  showSatellite(box: Box | null, url = '') {
    if (!box) {
      if (!this.photo) return;
      this.photo.remove();
      this.photo = null;
      this.map.getContainer().classList.remove('satellite');
      if (this.pin) this.map.setView(this.pin.getLatLng(), 19, { animate: false });
      return;
    }
    if (this.photo) { this.photo.setUrl(url); return; }
    this.photo = L.imageOverlay(url, box, { crossOrigin: 'anonymous', pane: 'satellite', interactive: false, className: 'photo' }).addTo(this.map);
    this.map.getContainer().classList.add('satellite');
    this.map.setView(this.pin?.getLatLng() ?? L.latLngBounds(box).getCenter(), 8, { animate: false });
  }

  resize() { this.map.invalidateSize(); }
  centre(): LatLon { const c = this.map.getCenter(); return { lat: c.lat, lon: c.lng }; }
  setTool(t: Tool) {
    this.tool = t;
    this.map.getContainer().classList.toggle('placing', t !== 'move');
  }

  setSite(p: LatLon, recentre: boolean) {
    if (!this.pin) {
      this.pin = L.marker([p.lat, p.lon], {
        draggable: true, title: 'Your tripod. Drag it to the exact spot.',
        icon: L.divIcon({ className: 'pin', iconSize: [28, 28], html: '<svg viewBox="0 0 28 28"><circle cx="14" cy="14" r="12"/><path d="M14 8v6m0 0-5 7m5-7 5 7m-5-7v7M10 8h8"/></svg>' }),
      }).addTo(this.map);
      this.pin.on('dragend', () => { const q = this.pin!.getLatLng(); this.ev.onPlace({ lat: q.lat, lon: q.lng }); });
    }
    this.pin.setLatLng([p.lat, p.lon]);
    if (recentre) this.map.setView([p.lat, p.lon], 19, { animate: false });
  }

  setSurface(s: Surface, visible: boolean) {
    this.overlay?.remove();
    this.overlay = null;
    if (!visible) return;
    const c = document.createElement('canvas');
    c.width = c.height = SIZE;
    const ctx = c.getContext('2d')!, img = ctx.createImageData(SIZE, SIZE);
    const tree = rgb(COLORS.tree), building = rgb(COLORS.building);
    for (let row = 0; row < SIZE; row++) for (let col = 0; col < SIZE; col++) {
      const i = (SIZE - 1 - row) * SIZE + col, o = (row * SIZE + col) * 4;
      if (s.kind[i] === Kind.Open) continue;
      const color = s.kind[i] === Kind.Tree ? tree : building;
      const light = 0.75 + Math.min(0.5, s.height[i] / 30);
      for (let k = 0; k < 3; k++) img.data[o + k] = Math.min(255, color[k] * light);
      img.data[o + 3] = 95 + Math.min(120, s.height[i] * 9);
    }
    ctx.putImageData(img, 0, 0);
    const sw = s.frame.toLatLon(-RADIUS - 0.5, -RADIUS - 0.5), ne = s.frame.toLatLon(RADIUS + 0.5, RADIUS + 0.5);
    this.overlay = L.imageOverlay(c.toDataURL(), [[sw.lat, sw.lon], [ne.lat, ne.lon]], { className: 'heights', pane: 'heights', interactive: false }).addTo(this.map);
  }

  setEdits(edits: Edit[], selected: string | null) {
    this.edits.clearLayers();
    for (const e of edits) {
      const color = e.type === 'tree' ? COLORS.tree : e.type === 'building' ? COLORS.building : '#ffffff';
      L.circle([e.lat, e.lon], { radius: e.radius, color, weight: e.id === selected ? 4 : 2, dashArray: e.type === 'clear' ? '4 5' : undefined, fillOpacity: 0.15, bubblingMouseEvents: false })
        .on('click', () => this.ev.onSelect(e.id)).addTo(this.edits);
    }
  }

  /** Shows which way to point: a wedge for the whole window, a line for this moment. */
  setSight(s: Surface | null, plan: Plan | null, now: Point | null) {
    this.sight.clearLayers();
    if (!s || !plan || !now) return;
    const at = (az: number, d: number): L.LatLngTuple => {
      const p = s.frame.toLatLon(Math.sin((az * Math.PI) / 180) * d, Math.cos((az * Math.PI) / 180) * d);
      return [p.lat, p.lon];
    };
    const span = plan.path.filter((p) => p.t >= plan.best.from.t && p.t <= plan.best.to.t);
    L.polygon([[s.site.lat, s.site.lon], ...span.map((p) => at(p.az, 45))], { color: COLORS.target, weight: 1, fillOpacity: 0.16, interactive: false }).addTo(this.sight);
    if (now.alt > 0) {
      L.polyline([[s.site.lat, s.site.lon], at(now.az, 60)], { color: COLORS.target, weight: 3, dashArray: now.clear ? undefined : '3 8', interactive: false }).addTo(this.sight);
    }
  }
}
