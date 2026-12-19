/**
 * Where a tile of a map of the past comes from: shared by the page (which tiles a view needs) and the server (which tile
 * of which maker to relay). A map in past/maps.json names its maker's address in one of three forms:
 *
 *   https://…/{z}/{x}/{y}.png            a tile service (XYZ, Web Mercator), as most are
 *   https://…&BBOX={bbox-epsg-3857}&…    a WMS that draws Web Mercator: the same tiles, asked for by their box
 *   https://…&BBOX={bbox}&…  + "grid"    a WMS that draws only in a UTM grid (many national and city archives).
 *                                        "grid" names it: "EPSG:326NN" (WGS 84) or "EPSG:258NN" (ETRS89), zones north
 *
 * Tiles of a grid map are squares of that grid, 256 px each, and their keys read <id>/u<size in metres>/<column>/<row>.
 */
export interface PastSource { id: string; url: string; /** least and greatest zoom; not used by grid maps, whose detail is GRID_SIZES */ z: [number, number]; /** west, south, east, north */ b: [number, number, number, number]; grid?: string }

/** Square sizes in metres for grid maps: 256 px each, so 0.5 m to 32 m a pixel. */
export const GRID_SIZES = [128, 256, 512, 1024, 2048, 4096, 8192];
const MERC = 20037508.342789244;

/** The UTM zone of a grid name, or null if it is not one this reads. */
export function gridZone(grid: string | undefined): number | null {
  const m = /^EPSG:(326|258)(\d{2})$/.exec(grid ?? ''); const z = m ? +m[2] : 0; return z >= 1 && z <= 60 ? z : null;
}

// Transverse Mercator, Krüger series to the third order: well under a millimetre within a zone. The GRS80 and WGS 84
// ellipsoids differ by a tenth of a millimetre at the pole, so one serves both.
const a = 6378137, f = 1 / 298.257222101, n = f / (2 - f), k0 = 0.9996, E0 = 500000;
const A = (a / (1 + n)) * (1 + n ** 2 / 4 + n ** 4 / 64);
const al = [n / 2 - (2 * n ** 2) / 3 + (5 * n ** 3) / 16, (13 * n ** 2) / 48 - (3 * n ** 3) / 5, (61 * n ** 3) / 240];
const be = [n / 2 - (2 * n ** 2) / 3 + (37 * n ** 3) / 96, n ** 2 / 48 + n ** 3 / 15, (17 * n ** 3) / 480];
const de = [2 * n - (2 * n ** 2) / 3 - 2 * n ** 3, (7 * n ** 2) / 3 - (8 * n ** 3) / 5, (56 * n ** 3) / 15];
const ec = (2 * Math.sqrt(n)) / (1 + n); // the eccentricity
const meridian = (zone: number) => ((zone * 6 - 183) * Math.PI) / 180;

/** lon/lat (degrees) → [easting, northing] in metres, in a northern UTM zone */
export function toUtm(zone: number, lon: number, lat: number): [number, number] {
  const p = (lat * Math.PI) / 180, l = (lon * Math.PI) / 180 - meridian(zone), s = Math.sin(p);
  const t = Math.sinh(Math.atanh(s) - ec * Math.atanh(ec * s)), xi = Math.atan2(t, Math.cos(l)), eta = Math.atanh(Math.sin(l) / Math.sqrt(1 + t * t));
  let x = xi, y = eta;
  for (let j = 1; j <= 3; j++) { x += al[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta); y += al[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta); }
  return [E0 + k0 * A * y, k0 * A * x];
}
/** [easting, northing] in a northern UTM zone → lon/lat (degrees) */
export function fromUtm(zone: number, e: number, nn: number): [number, number] {
  const xi = nn / (k0 * A), eta = (e - E0) / (k0 * A);
  let x = xi, y = eta;
  for (let j = 1; j <= 3; j++) { x -= be[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta); y -= be[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta); }
  const chi = Math.asin(Math.sin(x) / Math.cosh(y));
  let p = chi; for (let j = 1; j <= 3; j++) p += de[j - 1] * Math.sin(2 * j * chi);
  return [((meridian(zone) + Math.atan2(Math.sinh(y), Math.cos(x))) * 180) / Math.PI, (p * 180) / Math.PI];
}

/**
 * Whether a map from maps.json can be used: its bounds and zoom levels are numbers, and a grid, when named, is one this
 * reads. With `url`, also that the address is https and has the placeholder its kind needs (the server checks this).
 */
export function usable(m: Partial<PastSource>, url = false): boolean {
  const nums = (a: unknown, n: number) => Array.isArray(a) && a.length === n && a.every((v) => typeof v === 'number' && Number.isFinite(v));
  if (!nums(m.b, 4) || !nums(m.z, 2) || typeof m.id !== 'string') return false;
  if (m.grid != null && !gridZone(m.grid)) return false;
  if (!url) return true;
  if (typeof m.url !== 'string' || !/^https:\/\//.test(m.url)) return false;
  return m.grid ? m.url.includes('{bbox}') : m.url.includes('{bbox-epsg-3857}') || (m.url.includes('{z}') && m.url.includes('{x}') && m.url.includes('{y}'));
}

/** A map's bounds as [west, south, east, north] in its grid's metres, widened by a margin. */
export function gridBounds(m: Pick<PastSource, 'b'>, zone: number, margin = 2000): [number, number, number, number] {
  const c = [toUtm(zone, m.b[0], m.b[1]), toUtm(zone, m.b[0], m.b[3]), toUtm(zone, m.b[2], m.b[1]), toUtm(zone, m.b[2], m.b[3])];
  return [Math.min(...c.map((q) => q[0])) - margin, Math.min(...c.map((q) => q[1])) - margin, Math.max(...c.map((q) => q[0])) + margin, Math.max(...c.map((q) => q[1])) + margin];
}

/** A tile key without its map id ("16/19826/24228" or "u256/1523/22733"), read and checked against the map; null if it is not one of its tiles. */
export function parseTile(m: PastSource, rest: string): { kind: 'xyz'; z: number; x: number; y: number } | { kind: 'grid'; zone: number; s: number; i: number; j: number } | null {
  const zone = gridZone(m.grid);
  if (zone) {
    const q = /^u(\d{3,4})\/(\d{1,5})\/(\d{1,6})$/.exec(rest); if (!q) return null; const s = +q[1], i = +q[2], j = +q[3]; if (!GRID_SIZES.includes(s)) return null;
    const [w, so, e, no] = gridBounds(m, zone); if ((i + 1) * s < w || i * s > e || (j + 1) * s < so || j * s > no) return null;
    return { kind: 'grid', zone, s, i, j };
  }
  const q = /^(\d{1,2})\/(\d{1,7})\/(\d{1,7})$/.exec(rest); if (!q) return null; const z = +q[1], x = +q[2], y = +q[3];
  return z < m.z[0] || z > m.z[1] || x >= 2 ** z || y >= 2 ** z ? null : { kind: 'xyz', z, x, y };
}

/** The maker's address for a tile, or null if the key is not one of the map's tiles. */
export function makerUrl(m: PastSource, rest: string): string | null {
  const t = parseTile(m, rest); if (!t) return null;
  if (t.kind === 'grid') return m.url.replace('{bbox}', [t.i * t.s, t.j * t.s, (t.i + 1) * t.s, (t.j + 1) * t.s].join(','));
  const s = (2 * MERC) / 2 ** t.z, box = [-MERC + t.x * s, MERC - (t.y + 1) * s, -MERC + (t.x + 1) * s, MERC - t.y * s].map((v) => v.toFixed(2)).join(',');
  return m.url.replace('{z}', String(t.z)).replace('{x}', String(t.x)).replace('{y}', String(t.y)).replace('{bbox-epsg-3857}', box);
}
