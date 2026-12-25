import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { City } from '../web/src/engine/tiles.ts';
import { hasSea } from '../web/src/engine/water.ts';

// The mirrored pass draws the city a second time. City.seaInView is one of the two things that can ask for it, and it used to
// answer yes for a city with no sea at all as soon as a low view looked past the edge of the baked area.
const N = 100, BOX = [-43000, -28000, 72000, 70000, N, N];
/** a view from the middle of the box: at 12 degrees from far off the top of it leaves the box, at 60 it does not */
const camera = (dist: number, tilt: number) => {
  const c = new THREE.PerspectiveCamera(20, 16 / 9, 10, 200000), t = (tilt * Math.PI) / 180;
  c.position.set(-7000, Math.sin(t) * dist, 7000 + Math.cos(t) * dist); c.lookAt(-7000, 0, 7000); c.updateMatrixWorld(true); return c;
};
const city = (shore: Uint8Array | null) => {
  const c = Object.create(City.prototype); Object.assign(c, { shoreData: shore, shoreBox: BOX, tidal: hasSea(shore), ray: new THREE.Raycaster() }); return c as { seaInView(cam: THREE.PerspectiveCamera): boolean };
};
const dry = () => new Uint8Array(N * N);

describe('when the city is mirrored for the sea', () => {
  it('never, in a city whose shore raster holds no sea, even looking past its edge', () => {
    expect(city(dry()).seaInView(camera(25000, 12))).toBe(false);
  });
  it('still, in a city by the sea, looking past the edge of the raster', () => {
    const d = dry(); d[0] = 1; // one faint cell in a corner this view cannot see: only the way out of the box can answer yes
    expect(city(d).seaInView(camera(25000, 12))).toBe(true);
    expect(city(d).seaInView(camera(2000, 60))).toBe(false);
  });
  it('still, when sea fills the middle of the view', () => {
    const d = dry(); for (let r = 45; r < 55; r++) d.fill(200, r * N + 45, r * N + 55);
    expect(city(d).seaInView(camera(2000, 60))).toBe(true);
  });
  it('when the shore raster is missing, because then nothing is known', () => {
    expect(city(null).seaInView(camera(2000, 60))).toBe(true);
  });
});
