import * as THREE from 'three';
import { LAYERS, addLayer, type Layer } from './layers.ts';

/**
 * Lines and dots a city may bake beside its tiles: things that have a place but are not buildings or feeds, such as an old
 * shoreline, a flood line, power lines. /city/o/meta.json lists them; each is /city/o/<id>.json, in metres east and north
 * of the city's centre: { lines: [[x, n, x, n, ...], ...], points: [x, n, ...] }. Each becomes a layer, off until asked for.
 * They are drawn over the city and show through it: most of them are under the ground or not there yet.
 */
interface OverlayInfo { id: string; name: string; color: string; group?: Layer['group']; note?: string }

export class Overlays {
  private objs = new Map<string, THREE.Object3D | 'loading'>(); private v = '';
  constructor(private scene: THREE.Scene, private height: (x: number, z: number) => number) {}

  /** Read the list and add its layers. Quiet in a city that has none. */
  async load(): Promise<boolean> {
    try {
      const r = await fetch('/city/o/meta.json', { priority: 'low' }); if (!r.ok) return false; const m = (await r.json()) as { v: string; overlays: OverlayInfo[] }; this.v = m.v;
      for (const o of m.overlays) addLayer({ id: 'o:' + o.id, name: o.name, group: o.group ?? 'Under the city', on: false, icon: 'dot', color: /^#[0-9a-f]{6}$/i.test(o.color) ? o.color : '#c9a23f', far: 99, note: o.note, overlay: o.id });
      return m.overlays.length > 0;
    } catch { return false; }
  }

  /** Show what is switched on, fetching each the first time. */
  sync() {
    for (const l of LAYERS) {
      if (!l.overlay) continue; const o = this.objs.get(l.overlay);
      if (o && o !== 'loading') o.visible = l.on;
      else if (!o && l.on) { this.objs.set(l.overlay, 'loading'); void this.build(l).then((g) => { if (g) { g.visible = l.on; this.objs.set(l.overlay!, g); this.scene.add(g); } else this.objs.delete(l.overlay!); }); }
    }
  }

  private async build(l: Layer): Promise<THREE.Object3D | null> {
    try {
      const r = await fetch(`/city/o/${l.overlay}.json?v=${this.v}`); if (!r.ok) return null; const d = (await r.json()) as { lines?: number[][]; points?: number[] };
      const g = new THREE.Group(), col = new THREE.Color(l.color), P: number[] = [], at = (x: number, n: number, up: number) => { P.push(x, this.height(x, -n) + up, -n); };
      // long runs are cut every 40 m so they follow the ground instead of cutting through hills
      for (const s of d.lines ?? []) for (let i = 0; i + 3 < s.length; i += 2) { const k = Math.max(1, Math.ceil(Math.hypot(s[i + 2] - s[i], s[i + 3] - s[i + 1]) / 40)); for (let j = 0; j < k; j++) for (const f of [j / k, (j + 1) / k]) at(s[i] + (s[i + 2] - s[i]) * f, s[i + 1] + (s[i + 3] - s[i + 1]) * f, 2.5); }
      if (P.length) { const m = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(P, 3)), new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0.92, depthTest: false })); m.renderOrder = 45; m.frustumCulled = false; g.add(m); }
      const Q: number[] = []; for (let i = 0; i + 1 < (d.points?.length ?? 0); i += 2) { const x = d.points![i], n = d.points![i + 1]; Q.push(x, this.height(x, -n) + 3, -n); }
      if (Q.length) { const m = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(Q, 3)), new THREE.PointsMaterial({ color: col, size: 5, sizeAttenuation: false, transparent: true, opacity: 0.95, depthTest: false })); m.renderOrder = 45; m.frustumCulled = false; g.add(m); }
      return g;
    } catch { return null; }
  }
}
