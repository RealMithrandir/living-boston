import * as THREE from 'three';
import { toLat, toLon, toX, toZ } from '../../../shared/geo.ts';
import { fromUtm, GRID_SIZES, gridBounds, gridZone, toUtm, usable } from '../../../shared/pastgrid.ts';

/**
 * Maps and air photographs of earlier years, laid on the ground under today's buildings. A city lists them in
 * /city/past/maps.json (where each covers, which zoom levels it has, who to credit); the tiles themselves stay with their
 * makers and reach the page through the server, /city/past/<id>/<z>/<x>/<y>.png (or .jpg). Only the tiles in view are held.
 * A maker can be a tile service, or a WMS asked for tiles by their box, Web Mercator or a UTM grid: see shared/pastgrid.ts.
 * The tiles of a map in a UTM grid are squares of that grid, /city/past/<id>/u<metres>/<column>/<row>.jpg; its zoom levels are
 * not used. Every tile's address ends .jpg for an air photograph and .png for a map, whatever the maker sends: the server
 * says what the picture really is.
 */
export interface PastMap { id: string; year: number; name: string; credit: string; /** west, south, east, north */ b: [number, number, number, number]; /** least and greatest zoom */ z: [number, number]; photo: boolean;
  /** the maker's own address; only the server reads it */ url?: string; /** "EPSG:326NN" or "EPSG:258NN" for a WMS that draws only in that UTM grid */ grid?: string }
const MAX = 40, SEG = 6;
const gridKey = (id: string, S: number, e: number, n: number) => `${id}/u${S}/${Math.floor(e / S)}/${Math.floor(n / S)}`;

export class PastMaps {
  maps: PastMap[] = []; current: PastMap | null = null;
  private group = new THREE.Group(); private tiles = new Map<string, THREE.Mesh>(); // pictures are decoded off the main thread where the browser can, so choosing a map does not make the scene stutter
  private bitmaps = typeof createImageBitmap === 'function' ? new THREE.ImageBitmapLoader().setOptions({ imageOrientation: 'flipY' }) : null; private loader = new THREE.TextureLoader();
  constructor(scene: THREE.Scene, private height: (x: number, z: number) => number, private view: () => { x: number; z: number; mpp: number }) { this.group.renderOrder = 1; scene.add(this.group); }

  async load() { try { const r = await fetch('/city/past/maps.json', { priority: 'low' }); if (r.ok) this.maps = ((await r.json()) as { maps: PastMap[] }).maps.filter((m) => usable(m)); } catch { /* a city without them */ } return this.maps.length > 0; }
  /** The maps that cover a place, oldest first. */
  at(x: number, z: number) { const lon = toLon(x), lat = toLat(z); return this.maps.filter((m) => lon >= m.b[0] && lon <= m.b[2] && lat >= m.b[1] && lat <= m.b[3]); }
  show(id: string | null) { this.current = this.maps.find((m) => m.id === id) ?? null; this.update(); }
  /**
   * The latest map from a year or before that really has a sheet at a place. A map's stated bounds are wider than its
   * sheets, so the nearest few are tried, newest first, by asking for the one tile over the place.
   */
  private sheets = new Map<string, Promise<boolean>>();
  async best(x: number, z: number, year: number): Promise<PastMap | null> {
    const lon = toLon(x), lat = toLat(z);
    for (const m of this.at(x, z).filter((q) => q.year <= year).reverse().slice(0, 6)) {
      const zone = gridZone(m.grid), zz = Math.min(m.z[1], Math.max(m.z[0], 16)), n = 2 ** zz;
      const k = zone ? gridKey(m.id, 256, ...toUtm(zone, lon, lat)) : `${m.id}/${zz}/${Math.floor(((lon + 180) / 360) * n)}/${Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n)}`;
      let c = this.sheets.get(k); if (!c) this.sheets.set(k, (c = fetch(`/city/past/${k}.${m.photo ? 'jpg' : 'png'}`).then((r) => r.ok, () => false)));
      if (await c) return m;
    }
    return null;
  }

  /** Keep the tiles under the view, at the detail the view can use. Called a few times a second. */
  update() {
    const m = this.current, want = new Set<string>();
    const zone = gridZone(m?.grid);
    if (m && zone) {
      const v = this.view(), [e, nn] = toUtm(zone, toLon(v.x), toLat(v.z)), R = Math.min(Math.max(v.mpp * 1100, 250), 9000), [bw, bs, be, bn] = gridBounds(m, zone);
      // the finest squares whose pixels are no smaller than the view's, then coarser until few enough cover it
      let k = GRID_SIZES.findIndex((S) => S / 256 >= v.mpp * 0.8); if (k < 0) k = GRID_SIZES.length - 1;
      for (; k < GRID_SIZES.length; k++) {
        const S = GRID_SIZES[k], i0 = Math.floor(Math.max(e - R, bw) / S), i1 = Math.floor(Math.min(e + R, be) / S), j0 = Math.floor(Math.max(nn - R, bs) / S), j1 = Math.floor(Math.min(nn + R, bn) / S);
        if (i1 < i0 || j1 < j0) break; if ((i1 - i0 + 1) * (j1 - j0 + 1) > MAX && k < GRID_SIZES.length - 1) continue;
        for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) want.add(`${m.id}/u${S}/${i}/${j}`);
        break;
      }
    } else if (m) {
      const v = this.view(), lat = toLat(v.z), lon = toLon(v.x), R = Math.min(Math.max(v.mpp * 1100, 250), 9000);
      let z = Math.min(m.z[1], Math.max(m.z[0], Math.floor(Math.log2((156543.03 * Math.cos((lat * Math.PI) / 180)) / Math.max(v.mpp, 0.05))))), range = [0, 0, 0, 0];
      const dLat = R / 111132, dLon = R / (111320 * Math.cos((lat * Math.PI) / 180));
      for (; ; z--) {
        const n = 2 ** z, tx = (l: number) => Math.floor(((l + 180) / 360) * n), ty = (l: number) => Math.floor(((1 - Math.asinh(Math.tan((l * Math.PI) / 180)) / Math.PI) / 2) * n);
        range = [tx(Math.max(lon - dLon, m.b[0])), ty(Math.min(lat + dLat, m.b[3])), tx(Math.min(lon + dLon, m.b[2])), ty(Math.max(lat - dLat, m.b[1]))];
        if ((range[2] - range[0] + 1) * (range[3] - range[1] + 1) <= MAX || z <= m.z[0]) break;
      }
      if ((range[2] - range[0] + 1) * (range[3] - range[1] + 1) <= MAX) for (let x = range[0]; x <= range[2]; x++) for (let y = range[1]; y <= range[3]; y++) want.add(`${m.id}/${z}/${x}/${y}`);
    }
    for (const [k, o] of this.tiles) if (!want.has(k)) { this.group.remove(o); o.geometry.dispose(); const mat = o.material as THREE.MeshBasicMaterial; (mat.map?.image as ImageBitmap | undefined)?.close?.(); mat.map?.dispose(); mat.dispose(); this.tiles.delete(k); }
    for (const k of want) if (!this.tiles.has(k)) this.add(k);
  }

  private add(key: string) {
    const [, zs, xs, ys] = key.split('/'), z = +zs, x = +xs, y = +ys, n = 2 ** z, P: number[] = [], U: number[] = [], I: number[] = [], zone = zs.startsWith('u') ? gridZone(this.current?.grid) : null, S = +zs.slice(1);
    for (let j = 0; j <= SEG; j++) for (let i = 0; i <= SEG; i++) {
      // a grid square: row j runs down from its north edge, as the picture does
      if (zone) { const [lon, lat] = fromUtm(zone, (x + i / SEG) * S, (y + 1 - j / SEG) * S), wx = toX(lon), wz = toZ(lat); P.push(wx, this.height(wx, wz) + 0.6, wz); U.push(i / SEG, 1 - j / SEG); continue; }
      const lon = ((x + i / SEG) / n) * 360 - 180, lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + j / SEG)) / n))) * 180) / Math.PI, wx = toX(lon), wz = toZ(lat);
      P.push(wx, this.height(wx, wz) + 0.6, wz); U.push(i / SEG, 1 - j / SEG);
    }
    for (let j = 0; j < SEG; j++) for (let i = 0; i < SEG; i++) { const a = j * (SEG + 1) + i, b = a + 1, c = a + SEG + 1, d = c + 1; I.push(a, c, b, b, c, d); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); g.setIndex(I);
    // drawn just over the ground and under everything standing on it
    const mat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -40 }), mesh = new THREE.Mesh(g, mat); mesh.renderOrder = 1; mesh.frustumCulled = false;
    this.tiles.set(key, mesh); this.group.add(mesh);
    const url = `/city/past/${key}.${this.current?.photo ? 'jpg' : 'png'}`, use = (t: THREE.Texture) => { if (this.tiles.get(key) !== mesh) { t.dispose(); (t.image as ImageBitmap)?.close?.(); return; } t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.needsUpdate = true; mat.map = t; mat.opacity = 0.95; mat.needsUpdate = true; }, none = () => { /* no tile here: the ground shows through */ };
    if (this.bitmaps) this.bitmaps.load(url, (bmp) => { const t = new THREE.Texture(bmp as unknown as HTMLImageElement); t.flipY = false; use(t); }, undefined, none); else this.loader.load(url, use, undefined, none);
  }
}
