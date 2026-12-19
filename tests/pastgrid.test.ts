import { describe, expect, it } from 'vitest';
import { fromUtm, gridBounds, gridZone, makerUrl, parseTile, toUtm, usable, type PastSource } from '../shared/pastgrid.ts';

/** Snyder's series for Transverse Mercator (USGS Professional Paper 1395, eq. 8-9 to 8-15): a separate derivation to check against. */
function snyder(zone: number, lon: number, lat: number): [number, number] {
  const a = 6378137, f = 1 / 298.257222101, e2 = f * (2 - f), ep2 = e2 / (1 - e2), k0 = 0.9996, p = (lat * Math.PI) / 180, l0 = ((zone * 6 - 183) * Math.PI) / 180;
  const N = a / Math.sqrt(1 - e2 * Math.sin(p) ** 2), T = Math.tan(p) ** 2, C = ep2 * Math.cos(p) ** 2, A = ((lon * Math.PI) / 180 - l0) * Math.cos(p);
  const M = a * ((1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256) * p - ((3 * e2) / 8 + (3 * e2 ** 2) / 32 + (45 * e2 ** 3) / 1024) * Math.sin(2 * p) + ((15 * e2 ** 2) / 256 + (45 * e2 ** 3) / 1024) * Math.sin(4 * p) - ((35 * e2 ** 3) / 3072) * Math.sin(6 * p));
  const x = k0 * N * (A + ((1 - T + C) * A ** 3) / 6 + ((5 - 18 * T + T ** 2 + 72 * C - 58 * ep2) * A ** 5) / 120);
  const y = k0 * (M + N * Math.tan(p) * (A ** 2 / 2 + ((5 - T + 9 * C + 4 * C ** 2) * A ** 4) / 24 + ((61 - 58 * T + T ** 2 + 600 * C - 330 * ep2) * A ** 6) / 720));
  return [500000 + x, y];
}

describe('UTM grids for maps of the past', () => {
  it('reads grid names', () => {
    expect(gridZone('EPSG:25833')).toBe(33); expect(gridZone('EPSG:32619')).toBe(19);
    expect(gridZone(undefined)).toBeNull(); expect(gridZone('EPSG:3857')).toBeNull(); expect(gridZone('EPSG:32661')).toBeNull(); expect(gridZone('EPSG:32700')).toBeNull();
  });
  it('agrees with a separate derivation to a centimetre and round-trips to a millimetre', () => {
    expect(toUtm(33, 15, 0)).toEqual([500000, 0]);
    for (const [zone, lon, lat] of [[33, 13.405, 52.52], [33, 13.08, 52.34], [33, 13.76, 52.68], [19, -71.06, 42.36], [10, -122.33, 47.61], [31, 2.35, 48.86]]) {
      const [e, n] = toUtm(zone, lon, lat), [se, sn] = snyder(zone, lon, lat);
      expect(Math.abs(e - se)).toBeLessThan(0.01); expect(Math.abs(n - sn)).toBeLessThan(0.01);
      const [lo, la] = fromUtm(zone, e, n); expect(Math.abs(lo - lon) * 111320 * Math.cos((lat * Math.PI) / 180)).toBeLessThan(1e-3); expect(Math.abs(la - lat) * 111132).toBeLessThan(1e-3);
    }
  });
});

describe('tiles of a map of the past', () => {
  const xyz: PastSource = { id: 'atlas-1874', url: 'https://tiles.example.org/atlas/{z}/{x}/{y}.png', z: [12, 19], b: [-71.2, 42.2, -70.9, 42.5] };
  const wms: PastSource = { id: 'photo-1953', url: 'https://maps.example.org/wms?REQUEST=GetMap&CRS=EPSG:3857&BBOX={bbox-epsg-3857}&WIDTH=256&HEIGHT=256', z: [12, 18], b: [13.02, 52.31, 13.79, 52.69] };
  const grid: PastSource = { id: 'photo-1928', url: 'https://maps.example.org/wms?REQUEST=GetMap&CRS=EPSG:25833&BBOX={bbox}&WIDTH=256&HEIGHT=256', z: [12, 18], b: [13.05, 52.33, 13.77, 52.69], grid: 'EPSG:25833' };

  it('fills a tile service address as before', () => {
    expect(makerUrl(xyz, '16/19826/24228')).toBe('https://tiles.example.org/atlas/16/19826/24228.png');
    expect(makerUrl(xyz, '11/600/700')).toBeNull(); // below the map's zoom levels
    expect(makerUrl(xyz, '12/4096/1')).toBeNull(); // no such tile
  });
  it('asks a Web Mercator WMS for the box of the tile', () => {
    expect(makerUrl(wms, '1/0/0')).toBeNull(); // below its zoom levels
    const box = makerUrl(wms, '12/2200/1342')!.match(/BBOX=([^&]+)/)![1].split(',').map(Number), s = (2 * 20037508.342789244) / 4096;
    expect(box[2] - box[0]).toBeCloseTo(s, 1); expect(box[3] - box[1]).toBeCloseTo(s, 1); expect(box[0]).toBeCloseTo(-20037508.342789244 + 2200 * s, 1); expect(box[3]).toBeCloseTo(20037508.342789244 - 1342 * s, 1);
  });
  it('asks a grid WMS for a square of its grid, and only near the map', () => {
    const [e, n] = toUtm(33, 13.405, 52.52), i = Math.floor(e / 256), j = Math.floor(n / 256);
    expect(makerUrl(grid, `u256/${i}/${j}`)).toContain(`BBOX=${i * 256},${j * 256},${(i + 1) * 256},${(j + 1) * 256}&`);
    expect(parseTile(grid, `u300/${i}/${j}`)).toBeNull(); // not one of the square sizes
    expect(parseTile(grid, `u256/${i + 500}/${j}`)).toBeNull(); // 128 km east, far outside the map
    expect(parseTile(grid, '16/35210/21493')).toBeNull(); // a grid map has no Web Mercator tiles
    expect(parseTile(xyz, `u256/${i}/${j}`)).toBeNull(); // and a tile service no grid squares
    const [w, s, ea, no] = gridBounds(grid, 33, 0);
    expect(usable(xyz, true) && usable(wms, true) && usable(grid, true)).toBe(true);
    expect(usable({ ...grid, grid: 'EPSG:31468' })).toBe(false); // a grid this does not read is left out, not taken for tiles
    expect(usable({ ...grid, url: grid.url.replace('{bbox}', '{bbox-epsg-3857}') }, true)).toBe(false);
    expect(usable({ ...xyz, url: 'http://tiles.example.org/{z}/{x}/{y}.png' }, true)).toBe(false);
    expect(usable({ ...xyz, grid: null } as any, true)).toBe(true); // no grid, however it is written
    expect(usable({ ...xyz, b: [1, 2, 3] as any })).toBe(false); expect(w).toBeLessThan(e); expect(ea).toBeGreaterThan(e); expect(s).toBeLessThan(n); expect(no).toBeGreaterThan(n);
  });
});
