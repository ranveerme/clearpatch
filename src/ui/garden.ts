/** Stand at your tripod and look up. Everything is drawn at its true angle in the sky. */
import * as T from 'three';
import * as A from 'astronomy-engine';
import { Kind, RADIUS, SIZE, type Surface } from '../scene/surface';
import { TELESCOPE_HEIGHT, horizonAt, type Horizon } from '../scene/horizon';
import { altAz, altitudeOf, bodyDirection, fromRaDec, skyRotation, toHorizontal, type Night, type Vec } from '../sky/night';
import { fieldOfView, type Plan, type Rig } from '../sky/planner';
import type { Cover } from '../data/weather';
import { cloudField, N as CLOUD_SIZE } from './clouds';
import { clock, surveyImage } from './format';
import { photoTile } from '../data/imagery';

const RAD = Math.PI / 180;
const SKY = 1000;
const MAX_FOV = 104;
const PLANETS = [A.Body.Venus, A.Body.Mars, A.Body.Jupiter, A.Body.Saturn];

/** Altitude and azimuth to scene axes: x east, y up, z south. */
const place = (alt: number, az: number, r = SKY) =>
  new T.Vector3(Math.sin(az * RAD) * Math.cos(alt * RAD), Math.sin(alt * RAD), -Math.cos(az * RAD) * Math.cos(alt * RAD)).multiplyScalar(r);

export interface Constellations { lines: [number, number][][]; names: [string, number, number, number][] }
export type Star = [number, number, number, number, string?];

export class GardenView {
  private renderer: T.WebGLRenderer;
  private scene = new T.Scene();
  private camera = new T.PerspectiveCamera(65, 1, 0.1, 3000);
  private sky = new T.Group();
  private garden = new T.Group();
  private track = new T.Group();
  private frame = new T.Group();
  private moon: T.Mesh;
  private dome: T.Mesh<T.SphereGeometry, T.ShaderMaterial>;
  private clouds: T.Mesh<T.SphereGeometry, T.ShaderMaterial>;
  private stars: T.Points<T.BufferGeometry, T.ShaderMaterial>;
  private hemi = new T.HemisphereLight(0xb8c8ff, 0x1a2018, 0.3);
  private sun = new T.DirectionalLight(0xfff1dc, 0);
  private leafMaterial = new T.MeshBasicMaterial({ map: leafTexture(), alphaTest: 0.5, side: T.DoubleSide });
  private labels: HTMLElement;
  private yaw = Math.PI;
  private pitch = 25 * RAD;
  private queued = false;
  private daylight = false;
  private textures = new T.TextureLoader().setCrossOrigin('anonymous');
  private groundKey = '';
  private groundTexture: T.Texture | null = null;
  private frameKey = '';
  private trackPath: Plan['path'] | undefined;
  private moonLit = -1;
  private ctx: { night: Night; horizon: Horizon; plans: Plan[]; selected: Plan | null; time: number; rig: Rig; cloud: Cover | null } | null = null;

  constructor(private el: HTMLElement, private starRows: Star[], private con: Constellations, private onSelect: (id: string) => void) {
    this.renderer = new T.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    el.append(this.renderer.domElement);
    this.labels = document.createElement('div');
    this.labels.className = 'labels';
    el.append(this.labels);
    this.labels.addEventListener('click', (e) => {
      const id = (e.target as HTMLElement).closest<HTMLElement>('[data-id]')?.dataset.id;
      if (id) this.onSelect(id);
    });

    this.camera.rotation.order = 'YXZ';
    this.dome = this.makeDome();
    this.stars = this.makeStars();
    this.clouds = this.makeClouds();
    this.moon = new T.Mesh(new T.CircleGeometry(SKY * Math.tan(0.26 * RAD), 48), new T.MeshBasicMaterial({ transparent: true, depthWrite: false }));
    this.moon.renderOrder = 3;
    this.sky.matrixAutoUpdate = false;
    this.sky.add(this.stars, this.makeLines(), this.frame);
    this.scene.add(this.dome, this.clouds, this.sky, this.garden, this.track, this.moon, this.hemi, this.sun);
    this.sun.position.set(60, 120, 90);
    this.controls();
    new ResizeObserver(() => this.resize()).observe(el);
    this.resize();
  }

  // ---------- public ----------

  setSurroundings(s: Surface, hills: Float32Array | null) {
    this.garden.traverse((o) => { if (o instanceof T.Mesh) o.geometry.dispose(); if (o instanceof T.InstancedMesh) o.dispose(); });
    this.garden.clear();
    this.garden.add(this.makeGround(s), this.makeHills(hills));
    this.garden.add(this.makeBlocks(s, Kind.Building, new T.Color(0xb58f78), new T.Color(0x4b4f58)), this.makeBlocks(s, Kind.Tree, new T.Color(0x2c4222)), this.makeLeaves(s));
    this.draw();
  }

  update(ctx: NonNullable<GardenView['ctx']>) {
    const fresh = ctx.selected?.target.id !== this.ctx?.selected?.target.id;
    this.ctx = ctx;
    if (ctx.selected?.path !== this.trackPath) this.makeTrack();
    this.makeFrame();
    const when = new Date(ctx.time);
    const r = skyRotation(when, ctx.night.observer);
    // Columns are the J2000 axes turned to [north, west, up], then to scene axes.
    this.sky.matrix.set(
      -r[0][1], -r[1][1], -r[2][1], 0,
      r[0][2], r[1][2], r[2][2], 0,
      -r[0][0], -r[1][0], -r[2][0], 0,
      0, 0, 0, 1,
    );
    this.sky.matrixWorldNeedsUpdate = true;
    this.placeMoon(when);
    this.clouds.visible = !!ctx.cloud;
    if (ctx.cloud) this.fillClouds(ctx.cloud, ctx.time);
    this.light(altitudeOf(A.Body.Sun, when, ctx.night.observer));
    if (fresh && ctx.selected) this.lookWide();
    this.draw();
  }

  setDaylight(on: boolean) {
    this.daylight = on;
    if (this.ctx) this.light(altitudeOf(A.Body.Sun, new Date(this.ctx.time), this.ctx.night.observer));
    this.draw();
  }

  private look(az: number, alt: number, fov: number) {
    this.yaw = -az * RAD;
    this.pitch = Math.min(89.9, alt) * RAD;
    this.camera.fov = fov;
    this.draw();
  }
  /** Turns to the chosen target, wide enough to keep the garden below it in the picture. */
  lookWide() {
    const p = this.nowPoint();
    if (!p) return;
    const fov = Math.min(MAX_FOV, Math.max(60, p.alt + 24));
    this.look(p.az, fov / 2 - 14, fov);
  }
  /** Shows what the camera will frame. */
  zoomToFrame() {
    const p = this.nowPoint();
    if (p && this.ctx) this.look(p.az, p.alt, fieldOfView(this.ctx.rig).h * 1.8);
  }

  // ---------- sky ----------

  private nowPoint() {
    const c = this.ctx;
    return c?.selected?.path.reduce((a, b) => (Math.abs(b.t - c.time) < Math.abs(a.t - c.time) ? b : a)) ?? null;
  }

  private makeDome() {
    const m = new T.ShaderMaterial({
      side: T.BackSide, depthWrite: false, depthTest: false,
      uniforms: { top: { value: new T.Color() }, low: { value: new T.Color() } },
      vertexShader: 'varying float h; void main(){ h = normalize(position).y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
      fragmentShader: 'uniform vec3 top; uniform vec3 low; varying float h; void main(){ gl_FragColor = vec4(mix(low, top, pow(clamp(h*1.4+.05,0.,1.), .6)), 1.);\n#include <colorspace_fragment>\n}',
    });
    const mesh = new T.Mesh(new T.SphereGeometry(SKY * 2, 32, 24), m);
    mesh.renderOrder = -10;
    return mesh;
  }

  /** How much cloud lies in each direction: round the compass across, horizon to overhead up. */
  private fillClouds(cover: Cover, t: number) {
    const map = this.clouds.material.uniforms.amount.value as T.DataTexture, d = map.image.data as Uint8Array;
    for (let j = 0; j < 9; j++) for (let i = 0; i < 32; i++) d[j * 32 + i] = 255 * cover(t, (i + 0.5) * 11.25, (j + 0.5) * 10);
    map.needsUpdate = true;
  }

  /** A flat layer of cloud seen from below, in front of the stars and behind the garden. */
  private makeClouds() {
    const map = new T.DataTexture(cloudField(), CLOUD_SIZE, CLOUD_SIZE, T.RedFormat);
    map.wrapS = map.wrapT = T.RepeatWrapping;
    map.magFilter = T.LinearFilter;
    map.minFilter = T.LinearMipmapLinearFilter;
    map.generateMipmaps = true;
    map.needsUpdate = true;
    const amount = new T.DataTexture(new Uint8Array(32 * 9), 32, 9, T.RedFormat);
    amount.wrapS = T.RepeatWrapping;
    amount.magFilter = amount.minFilter = T.LinearFilter;
    const m = new T.ShaderMaterial({
      side: T.BackSide, transparent: true, depthWrite: false,
      uniforms: { map: { value: map }, amount: { value: amount }, tint: { value: new T.Color() } },
      vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
      fragmentShader: 'uniform sampler2D map, amount; uniform vec3 tint; varying vec3 d; void main(){ vec3 n = normalize(d); if (n.y < -.02) discard; float c = texture2D(amount, vec2(atan(n.x, -n.z) / 6.2831853, asin(clamp(n.y, 0., 1.)) / 1.5707963)).r; float v = texture2D(map, n.xz / (max(n.y, 0.) + .16) * .3).r; float s = max(.001, min(.12, min(c, 1. - c))); float a = c > .99 ? 1. : c < .01 ? 0. : smoothstep(1. - c - s, 1. - c + s, v); gl_FragColor = vec4(tint * (.7 + .5 * v), a * .96);\n#include <colorspace_fragment>\n}',
    });
    const mesh = new T.Mesh(new T.SphereGeometry(SKY * 1.9, 48, 32), m);
    mesh.renderOrder = 5;
    mesh.frustumCulled = false;
    return mesh;
  }

  private makeStars() {
    const n = this.starRows.length;
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), size = new Float32Array(n);
    const c = new T.Color();
    this.starRows.forEach(([ra, dec, mag, bv], i) => {
      pos.set(fromRaDec(ra, dec).map((v) => v * SKY), i * 3);
      // Colour index to a gentle blue-white-orange tint.
      const t = Math.min(1, Math.max(0, (bv + 0.2) / 1.8));
      c.setRGB(0.72 + 0.28 * Math.min(1, t * 1.6), 0.82 + 0.1 * Math.sin(t * Math.PI), 1 - 0.42 * t);
      const glow = Math.min(1, 1.15 - mag * 0.13);
      col.set([c.r * glow, c.g * glow, c.b * glow], i * 3);
      size[i] = Math.max(1.8, 8.5 - mag * 1.3);
    });
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(pos, 3));
    g.setAttribute('tint', new T.BufferAttribute(col, 3));
    g.setAttribute('size', new T.BufferAttribute(size, 1));
    const m = new T.ShaderMaterial({
      transparent: true, depthWrite: false, blending: T.AdditiveBlending,
      uniforms: { ratio: { value: 1 }, fade: { value: 1 } },
      vertexShader: 'attribute vec3 tint; attribute float size; varying vec3 c; uniform float ratio; void main(){ c = tint; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); gl_PointSize = size * ratio; }',
      fragmentShader: 'varying vec3 c; uniform float fade; void main(){ float d = length(gl_PointCoord - .5) * 2.; float a = smoothstep(1., .15, d); gl_FragColor = vec4(c, a * fade);\n#include <colorspace_fragment>\n}',
    });
    const p = new T.Points(g, m);
    p.frustumCulled = false;
    return p;
  }

  private makeLines() {
    const v: number[] = [];
    for (const seg of this.con.lines) for (let i = 1; i < seg.length; i++) {
      v.push(...fromRaDec(...seg[i - 1]).map((x) => x * SKY), ...fromRaDec(...seg[i]).map((x) => x * SKY));
    }
    const g = new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute(v, 3));
    const l = new T.LineSegments(g, new T.LineBasicMaterial({ color: 0x7f9fc0, transparent: true, opacity: 0.22, depthWrite: false }));
    l.frustumCulled = false;
    return l;
  }

  private makeTrack() {
    this.trackPath = this.ctx?.selected?.path;
    this.track.traverse((o) => { if (o instanceof T.Line) o.geometry.dispose(); });
    this.track.clear();
    const path = this.ctx?.selected?.path;
    if (!path) return;
    const add = (pts: typeof path, solid: boolean) => {
      if (pts.length < 2) return;
      const g = new T.BufferGeometry().setFromPoints(pts.map((p) => place(p.alt, p.az, SKY * 0.98)));
      const l = new T.Line(g, new T.LineBasicMaterial({ color: 0xf2b632, transparent: true, opacity: solid ? 0.95 : 0.25, depthWrite: false }));
      l.frustumCulled = false;
      l.renderOrder = 6; // stays visible through cloud
      this.track.add(l);
    };
    let run: typeof path = [];
    path.forEach((p, i) => {
      const ok = p.clear && p.dark;
      if (i && ok !== (path[i - 1].clear && path[i - 1].dark)) { add([...run, p], !ok); run = []; }
      run.push(p);
      if (i === path.length - 1) add(run, ok);
    });
  }

  private makeFrame() {
    const c = this.ctx!;
    const t = c.selected?.target, f = fieldOfView(c.rig);
    const key = t ? `${t.id}|${f.w}|${f.h}` : '';
    if (key === this.frameKey) return;
    this.frameKey = key;
    this.frame.clear();
    if (!t) return;
    const w = 2 * SKY * Math.tan((f.w / 2) * RAD), h = 2 * SKY * Math.tan((f.h / 2) * RAD);
    const centre = new T.Vector3(...fromRaDec(t.ra, t.dec));
    const north = new T.Vector3(...fromRaDec(t.ra, t.dec + 90));
    const west = new T.Vector3().crossVectors(centre, north);
    const holder = new T.Group();
    // Facing the viewer at the centre of the sphere: right is west, up is north.
    holder.matrixAutoUpdate = false;
    holder.matrix.makeBasis(west, north, centre.clone().negate()).setPosition(centre.clone().multiplyScalar(SKY));
    const edge = new T.LineLoop(
      new T.BufferGeometry().setFromPoints([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => new T.Vector3((x * w) / 2, (y * h) / 2, 0))),
      new T.LineBasicMaterial({ color: 0xf2b632, depthWrite: false, transparent: true }),
    );
    edge.frustumCulled = false;
    edge.renderOrder = 6;
    holder.add(edge);
    this.textures.load(surveyImage(t.ra, t.dec, f.w, f.h, 1000), (map) => {
      if (this.frameKey !== key) return map.dispose();
      map.colorSpace = T.SRGBColorSpace;
      const photo = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ map, transparent: true, blending: T.AdditiveBlending, depthWrite: false }));
      photo.renderOrder = 1;
      holder.add(photo);
      this.draw();
    });
    this.frame.add(holder);
  }

  private placeMoon(when: Date) {
    const { observer } = this.ctx!.night;
    const at = altAz(toHorizontal(skyRotation(when, observer), bodyDirection(A.Body.Moon, when, observer)));
    this.moon.position.copy(place(at.alt, at.az, SKY * 0.97));
    this.moon.lookAt(0, 0, 0);
    const lit = A.Illumination(A.Body.Moon, when).phase_fraction;
    const waxing = A.MoonPhase(when) < 180;
    if (Math.abs(lit - this.moonLit) < 0.005) return;
    this.moonLit = lit;
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!;
    g.fillStyle = '#23272b'; g.beginPath(); g.arc(64, 64, 63, 0, 7); g.fill();
    g.fillStyle = '#f4f0e2'; g.beginPath();
    const side = waxing ? 1 : -1;
    g.arc(64, 64, 63, -Math.PI / 2, Math.PI / 2, side < 0);
    g.ellipse(64, 64, 63 * Math.abs(1 - 2 * lit), 63, 0, Math.PI / 2, -Math.PI / 2, (lit < 0.5) === (side > 0));
    g.fill();
    const m = this.moon.material as T.MeshBasicMaterial;
    m.map?.dispose();
    m.map = new T.CanvasTexture(c);
    m.map.colorSpace = T.SRGBColorSpace;
    m.needsUpdate = true;
  }

  private light(sunAlt: number) {
    const u = this.dome.material.uniforms;
    // 0 in full darkness, 1 once the Sun is up.
    const day = this.daylight ? 1 : Math.min(1, Math.max(0, (sunAlt + 18) / 18));
    u.top.value.set(0x03060b).lerp(new T.Color(0x3f74ad), day ** 2);
    u.low.value.set(0x14191f).lerp(new T.Color(day > 0.95 ? 0xa9c4d9 : 0xc08a5e), day ** 1.6);
    this.clouds.material.uniforms.tint.value.set(0x2b3138).lerp(new T.Color(0xdfe6ea), day ** 1.6);
    this.stars.material.uniforms.fade.value = this.daylight ? 0.25 : 1 - day ** 1.5;
    this.hemi.intensity = 0.35 + day * 1.7;
    this.sun.intensity = this.daylight ? 2 : 0;
    this.leafMaterial.color.setScalar(0.1 + day * 0.9);
  }

  // ---------- garden ----------

  private makeGround(s: Surface) {
    const g = new T.PlaneGeometry(RADIUS * 2, RADIUS * 2, SIZE - 1, SIZE - 1).rotateX(-Math.PI / 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const col = i % SIZE, row = Math.floor(i / SIZE);
      p.setY(i, s.ground[(SIZE - 1 - row) * SIZE + col] - TELESCOPE_HEIGHT);
    }
    g.computeVertexNormals();
    const m = new T.MeshLambertMaterial({ color: 0x8a9a80 });
    const key = `${s.site.lat.toFixed(6)},${s.site.lon.toFixed(6)}`;
    const wear = (t: T.Texture) => { m.map = t; m.color.set(0xffffff); m.needsUpdate = true; this.draw(); };
    if (key === this.groundKey && this.groundTexture) wear(this.groundTexture);
    else {
      this.groundKey = key;
      this.groundTexture = null;
      void aerialPhoto(s).then((t) => { if (this.groundKey === key) { this.groundTexture = t; wear(t); } });
    }
    return new T.Mesh(g, m);
  }

  private makeHills(hills: Float32Array | null) {
    const n = hills?.length ?? 72, v: number[] = [], idx: number[] = [];
    for (let i = 0; i <= n; i++) {
      const az = (i / n) * 360, top = Math.max(0, hills?.[i % n] ?? 0);
      const a = place(top, az, 1), k = 940 / Math.hypot(a.x, a.z);
      v.push(a.x * k, a.y * k, a.z * k, a.x * k, -700, a.z * k);
      if (i < n) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    }
    const g = new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute(v, 3));
    g.setIndex(idx);
    return new T.Mesh(g, new T.MeshBasicMaterial({ color: 0x0b1110, side: T.DoubleSide }));
  }

  /** Solid shapes with sloping tops and upright sides, following the measured heights. */
  private makeBlocks(s: Surface, kind: Kind, side: T.Color, roof = side) {
    const v: number[] = [], c: number[] = [];
    const at = (x: number, y: number) => (y + RADIUS) * SIZE + x + RADIUS;
    const raw = (x: number, y: number) => Math.abs(x) <= RADIUS && Math.abs(y) <= RADIUS && s.kind[at(x, y)] === kind && Math.hypot(x, y) > 1.5;
    // Scan cells that are half roof, half ground would turn walls into slopes. The full-height
    // cell behind them sets the skyline, so leaving them out keeps the picture honest.
    const ragged = new Set<number>();
    if (kind === Kind.Building) {
      for (let y = -RADIUS; y <= RADIUS; y++) for (let x = -RADIUS; x <= RADIUS; x++) {
        if (!raw(x, y)) continue;
        let open = false, top = 0;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          if (raw(x + dx, y + dy)) top = Math.max(top, s.height[at(x + dx, y + dy)]); else open = true;
        }
        if (open && s.height[at(x, y)] < 0.7 * top) ragged.add(at(x, y));
      }
    }
    const is = (x: number, y: number) => raw(x, y) && !ragged.has(at(x, y));
    const corner = (cx: number, cy: number) => {
      // The highest neighbour, so the picture never shows open sky where the plan says blocked.
      let top = -Infinity;
      for (const [dx, dy] of [[0, 0], [-1, 0], [0, -1], [-1, -1]]) if (is(cx + dx, cy + dy)) { const i = at(cx + dx, cy + dy); top = Math.max(top, s.ground[i] + s.height[i]); }
      return top - TELESCOPE_HEIGHT;
    };
    const quad = (pts: number[][], shade: number, color = side) => {
      for (const k of [0, 1, 2, 0, 2, 3]) { v.push(...pts[k]); c.push(color.r * shade, color.g * shade, color.b * shade); }
    };
    for (let y = -RADIUS; y <= RADIUS; y++) for (let x = -RADIUS; x <= RADIUS; x++) {
      if (!is(x, y)) continue;
      const [w, e, so, n] = [x - 0.5, x + 0.5, -(y - 0.5), -(y + 0.5)];
      const sw = corner(x, y), se = corner(x + 1, y), nw = corner(x, y + 1), ne = corner(x + 1, y + 1);
      const low = s.ground[at(x, y)] - TELESCOPE_HEIGHT - 0.3;
      // A steep step in the scan is a wall, not a roof.
      const steep = Math.max(sw, se, nw, ne) - Math.min(sw, se, nw, ne) > 1.6;
      quad([[w, sw, so], [e, se, so], [e, ne, n], [w, nw, n]], 0.95, steep ? side : roof);
      if (!is(x, y - 1)) quad([[w, low, so], [e, low, so], [e, se, so], [w, sw, so]], 1);
      if (!is(x, y + 1)) quad([[e, low, n], [w, low, n], [w, nw, n], [e, ne, n]], 1);
      if (!is(x - 1, y)) quad([[w, low, n], [w, low, so], [w, sw, so], [w, nw, n]], 0.88);
      if (!is(x + 1, y)) quad([[e, low, so], [e, low, n], [e, ne, n], [e, se, so]], 0.88);
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(v, 3));
    g.setAttribute('color', new T.Float32BufferAttribute(c, 3));
    g.computeVertexNormals();
    return new T.Mesh(g, new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide }));
  }

  /** Sprays of leaves over the tree shapes. They stay close to the measured height. */
  private makeLeaves(s: Surface) {
    const spots: { x: number; y: number; z: number; r: number }[] = [];
    let seed = 7;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const near = (a: number) => (rand() - 0.5) * a;
    for (let y = -RADIUS; y <= RADIUS; y++) for (let x = -RADIUS; x <= RADIUS; x++) {
      const i = (y + RADIUS) * SIZE + x + RADIUS, d = Math.hypot(x, y);
      if (s.kind[i] !== Kind.Tree || d <= 1.5 || d > 110) continue;
      const far = d > 45;
      if (far && (x + y) % 2) continue;
      const h = s.height[i];
      const r = Math.min(h * 0.4, far ? 1.3 : 0.75);
      const add = (ox: number, oy: number, top: number) =>
        spots.push({ x: x + ox + near(0.7), z: -(y + oy) + near(0.7), y: s.ground[i] + top - r * 0.6 + near(0.4) - TELESCOPE_HEIGHT, r: r * (0.7 + rand() * 0.6) });
      add(0, 0, h);
      if (!far) add(0, 0, h);
      // Cover any side that stands clear of its neighbour, all the way down.
      for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (Math.hypot(x + ox, y + oy) > d) continue; // that side faces away from you
        for (let top = h; top > Math.max(0.3, s.height[i + oy * SIZE + ox] ?? 0); top -= far ? 1.2 : 0.45) add(ox * 0.6, oy * 0.6, top);
      }
    }
    // Three crossed cards make one spray that looks full from any side.
    const card = new T.PlaneGeometry(2, 2), pos: number[] = [], uv: number[] = [];
    for (const turn of [new T.Matrix4(), new T.Matrix4().makeRotationY(Math.PI / 2), new T.Matrix4().makeRotationX(Math.PI / 2)]) {
      const g = card.clone().applyMatrix4(turn).toNonIndexed();
      pos.push(...g.attributes.position.array); uv.push(...g.attributes.uv.array);
    }
    const spray = new T.BufferGeometry();
    spray.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    spray.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    const mesh = new T.InstancedMesh(spray, this.leafMaterial, spots.length);
    const m = new T.Matrix4(), q = new T.Quaternion(), e = new T.Euler(), c = new T.Color();
    spots.forEach((p, k) => {
      q.setFromEuler(e.set(near(0.9), rand() * Math.PI, near(0.9)));
      mesh.setMatrixAt(k, m.compose(new T.Vector3(p.x, p.y, p.z), q, new T.Vector3(p.r, p.r, p.r)));
      mesh.setColorAt(k, c.setHSL(0.23 + rand() * 0.07, 0.38, 0.2 + rand() * 0.16));
    });
    mesh.frustumCulled = false;
    return mesh;
  }

  // ---------- drawing ----------

  private resize() {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.stars.material.uniforms.ratio.value = this.renderer.getPixelRatio();
    this.draw();
  }

  private draw() {
    if (this.queued) return;
    this.queued = true;
    requestAnimationFrame(() => {
      this.queued = false;
      if (!this.el.clientWidth) return;
      this.camera.rotation.set(this.pitch, this.yaw, 0);
      this.camera.updateProjectionMatrix();
      this.camera.updateMatrixWorld();
      this.renderer.render(this.scene, this.camera);
      this.drawLabels();
    });
  }

  private drawLabels() {
    const c = this.ctx;
    if (!c) return;
    const w = this.el.clientWidth, h = this.el.clientHeight, fov = this.camera.fov;
    const rot = skyRotation(new Date(c.time), c.night.observer);
    const boxes: { x: number; y: number; w: number }[] = [];
    let html = '';
    const v = new T.Vector3();
    const put = (alt: number, az: number, cls: string, text: string, id = '', force = false) => {
      if (!force && alt < horizonAt(c.horizon, az)) return;
      v.copy(place(alt, az)).project(this.camera);
      if (v.z > 1 || Math.abs(v.x) > 1 || Math.abs(v.y) > 1) return;
      const x = ((v.x + 1) / 2) * w, y = ((1 - v.y) / 2) * h;
      const width = text.length * 8 + 24;
      if (!force && boxes.some((b) => x < b.x + b.w && b.x < x + width && Math.abs(b.y - y) < 22)) return;
      boxes.push({ x, y, w: width });
      const tag = id ? 'button' : 'span';
      html += `<${tag} class="${cls}" ${id ? `data-id="${id}"` : ''} style="transform:translate(${x.toFixed(1)}px,${y.toFixed(1)}px)">${text}</${tag}>`;
    };
    const eq = (dir: Vec) => altAz(toHorizontal(rot, dir));

    ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'].forEach((n, i) => put(0.5, i * 45, 'compass', n, '', true));
    const sel = c.selected;
    if (sel) {
      const at = eq(fromRaDec(sel.target.ra, sel.target.dec));
      const hidden = at.alt < horizonAt(c.horizon, at.az);
      put(at.alt, at.az, `target chosen${hidden ? ' hidden' : ''}${fov < 12 ? ' close' : ''}`, `${sel.target.name ?? sel.target.code}${hidden ? ' (behind something)' : ''}`, sel.target.id, true);
      if (fov > 12) for (const p of sel.path) if (p.t % 3600e3 === 0 && p.alt > 0) put(p.alt, p.az, 'hour', clock(p.t, c.night.zone));
    }
    const { observer } = c.night, when = new Date(c.time);
    const moon = eq(bodyDirection(A.Body.Moon, when, observer));
    if (moon.alt > 0) put(moon.alt, moon.az, 'moon', 'Moon');
    if (fov > 12) {
      for (const p of c.plans.slice(0, 14)) if (p !== sel) { const q = eq(fromRaDec(p.target.ra, p.target.dec)); if (q.alt > 0) put(q.alt, q.az, 'target', p.target.name ?? p.target.code, p.target.id); }
      for (const b of PLANETS) { const q = eq(bodyDirection(b, when, observer)); if (q.alt > 0) put(q.alt, q.az, 'planet', b); }
      for (const [ra, dec, , , name] of this.starRows) if (name) { const q = eq(fromRaDec(ra, dec)); if (q.alt > 0) put(q.alt, q.az, 'star', name); }
      for (const [name, ra, dec, rank] of this.con.names) if (rank <= 2) { const q = eq(fromRaDec(ra, dec)); if (q.alt > 0) put(q.alt, q.az, 'con', name); }
    }
    this.labels.innerHTML = html;
  }

  private controls() {
    const d = this.renderer.domElement;
    const held = new Map<number, { x: number; y: number }>();
    let spread = 0;
    const zoom = (k: number) => { this.camera.fov = Math.min(MAX_FOV, Math.max(0.6, this.camera.fov * k)); this.draw(); };
    d.addEventListener('pointerdown', (e) => { d.setPointerCapture(e.pointerId); held.set(e.pointerId, { x: e.clientX, y: e.clientY }); spread = 0; });
    const drop = (e: PointerEvent) => { held.delete(e.pointerId); spread = 0; };
    d.addEventListener('pointerup', drop);
    d.addEventListener('pointercancel', drop);
    d.addEventListener('pointermove', (e) => {
      const was = held.get(e.pointerId);
      if (!was) return;
      held.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (held.size === 2) {
        const [a, b] = [...held.values()], now = Math.hypot(a.x - b.x, a.y - b.y);
        if (spread) zoom(spread / now);
        spread = now;
        return;
      }
      const k = (this.camera.fov * RAD) / this.el.clientHeight;
      this.yaw += ((e.clientX - was.x) * k) / Math.max(0.2, Math.cos(this.pitch));
      this.pitch = Math.min(89.9 * RAD, Math.max(-60 * RAD, this.pitch + (e.clientY - was.y) * k));
      this.draw();
    });
    d.addEventListener('wheel', (e) => { e.preventDefault(); zoom(Math.exp(e.deltaY * 0.0012)); }, { passive: false });
    d.tabIndex = 0;
    d.setAttribute('aria-label', 'View from your tripod. Arrow keys look around, plus and minus zoom.');
    d.addEventListener('keydown', (e) => {
      const s = (this.camera.fov / 12) * RAD;
      if (e.key === 'ArrowLeft') this.yaw += s; else if (e.key === 'ArrowRight') this.yaw -= s;
      else if (e.key === 'ArrowUp') this.pitch = Math.min(1.569, this.pitch + s); else if (e.key === 'ArrowDown') this.pitch = Math.max(-1, this.pitch - s);
      else if (e.key === '+' || e.key === '=') return zoom(0.85); else if (e.key === '-') return zoom(1.18); else return;
      e.preventDefault();
      this.draw();
    });
  }
}

function leafTexture(): T.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  let seed = 11;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 420; i++) {
    const a = rand() * Math.PI * 2, r = 116 * rand() ** 0.7;
    g.fillStyle = `hsl(0 0% ${55 + rand() * 45}%)`;
    g.beginPath();
    g.ellipse(128 + Math.cos(a) * r, 128 + Math.sin(a) * r, 8 + rand() * 4, 3.5 + rand() * 2, rand() * Math.PI, 0, 7);
    g.fill();
  }
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace;
  return t;
}

/** Satellite picture of the garden, stretched exactly over the ground model. */
async function aerialPhoto(s: Surface): Promise<T.Texture> {
  const z = 18, n = 2 ** z, px = 1536;
  const world = (lat: number, lon: number) => ({ x: ((lon + 180) / 360) * n, y: ((1 - Math.asinh(Math.tan(lat * RAD)) / Math.PI) / 2) * n });
  const nw = s.frame.toLatLon(-RADIUS, RADIUS), se = s.frame.toLatLon(RADIUS, -RADIUS);
  const a = world(nw.lat, nw.lon), b = world(se.lat, se.lon), k = px / (b.x - a.x), ky = px / (b.y - a.y);
  const c = document.createElement('canvas');
  c.width = c.height = px;
  const g = c.getContext('2d')!;
  g.fillStyle = '#5c6a50';
  g.fillRect(0, 0, px, px);
  const jobs: Promise<void>[] = [];
  for (let y = Math.floor(a.y); y <= b.y; y++) for (let x = Math.floor(a.x); x <= b.x; x++) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = photoTile(z, x, y);
    jobs.push(img.decode().then(() => g.drawImage(img, (x - a.x) * k, (y - a.y) * ky, k + 1, ky + 1), () => undefined));
  }
  await Promise.all(jobs);
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
