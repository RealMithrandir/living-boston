import { describe, expect, it } from 'vitest';
import { byCell, farRuns } from '../web/src/engine/tiles.ts';

// positions as the baker writes them: int16 xyz + w, metres = value * 2047.9375 / 32767, z pointing south
const Q = 32767 / 2047.9375, at = (x: number, z: number) => [Math.round(x * Q), 0, Math.round(z * Q), 0];
// the cell numbering of farMasked in web/src/engine/env.ts, which masks the fragments, and of the mask bits tiles.ts sets
const cellOf = (x: number, z: number) => Math.floor((-z + 2000) / 1000) * 4 + Math.floor((x + 2000) / 1000);

describe('far tile cells', () => {
  it('keeps every triangle, files it under its cell, and keeps border-crossing ones always drawn', () => {
    const pts: [number, number][] = [], tris: number[][] = [];
    const tri = (a: [number, number], b: [number, number], c: [number, number]) => { const n = pts.length; pts.push(a, b, c); tris.push([n, n + 1, n + 2]); };
    for (let cx = -1800; cx < 2000; cx += 1000) for (let cz = -1800; cz < 2000; cz += 1000) tri([cx, cz], [cx + 50, cz], [cx, cz + 50]);
    tri([-10, 100], [10, 100], [0, 120]); // across the x = 0 border
    tri([1990, -500], [2100, -500], [2000, -400]); // partly outside the tile
    const p = new Int16Array(pts.flatMap(([x, z]) => at(x, z))), i = new Uint16Array(tris.flat());
    const { index, ends } = byCell(p, i);
    expect(ends[16]).toBe(i.length); expect([...index].sort((a, b) => a - b)).toEqual([...i].sort((a, b) => a - b));
    for (let c = 0; c <= 16; c++) for (let k = c ? ends[c - 1] : 0; k < ends[c]; k += 3) {
      const cells = [0, 1, 2].map((j) => { const v = index[k + j]; const [x, z] = pts[v]; return cellOf(x, z); });
      if (c < 16) expect(cells).toEqual([c, c, c]); else expect(new Set(cells).size > 1 || cells.some((q) => q < 0 || q > 15)).toBe(true);
    }
    expect(ends[16] - ends[15]).toBe(6); // the two border triangles
    for (let c = 0; c < 16; c++) expect(ends[c] - (c ? ends[c - 1] : 0)).toBe(3);
  });

  it('draws exactly the cells that are not masked, in at most nine runs', () => {
    const ends = new Uint32Array(17); for (let c = 0; c < 17; c++) ends[c] = (c + 1) * 30;
    const slot = () => { const r = { start: 0, count: Infinity }; return { geometry: { setDrawRange: (a: number, n: number) => Object.assign(r, { start: a, count: n }) }, r }; };
    for (const mask of [0, 1, 0b1010101010101010, 0b0101010101010101, 0xffff, 0b0110000000000110, 0x8000]) {
      const objs = Array.from({ length: 9 }, slot), t = { objs: objs as any, ends } as any; farRuns(t, mask);
      const drawn = new Set<number>(); for (const { r } of objs) for (let k = r.start; k < r.start + r.count; k += 30) drawn.add(k / 30);
      const want = new Set([...Array(17).keys()].filter((c) => c === 16 || !((mask >> c) & 1)));
      expect(drawn).toEqual(want);
    }
  });
});
