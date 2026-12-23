"""The city to come: what is approved or being built, drawn plain beside the city, from cities/<id>/future.geojson and from
the buildings and cableways OpenStreetMap marks as under construction (bake.py leaves them, already shaped, in <G>/future_osm.pkl).
  future.py <G> <OUT>     writes <OUT>/future/meta.json and mesh.bin.gz, read by web/src/live/future.ts. Nothing without either.

Each feature, in longitude and latitude, has properties:
  name      what the card calls it                       status   "construction" or "approved" (the default)
  top       metres above the ground (required)           base     metres above the ground of its underside (0): a deck
  width     for a line, metres across                    size     for a point, the side of a square column, metres
  project   the project it belongs to                     link     an https page about it          state   the project's status, in words
Polygons stand as they are, lines become ribbons and points columns. A long one is cut into 250 m pieces, so that clicking
picks the piece under the pointer rather than a box the size of the whole line.

mesh.bin: "LBF2", vertex count, index count (uint32 each), then positions (float32 x east, y up, z south, in metres from
the city's centre), indices (uint32), and one float32 per vertex: 0 approved, 1 under construction."""
import gzip, hashlib, json, os, pickle, struct, sys, time
import numpy as np, shapely, mapbox_earcut as earcut
from shapely.geometry import box, Polygon
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from geo import *

G, OUT = sys.argv[1:3]
SRC = os.path.join(CITY_DIR, 'future.geojson'); OSM = os.path.join(G, 'future_osm.pkl')
GJ = json.load(open(SRC, encoding='utf8')) if os.path.exists(SRC) else {'features': []}
RISING = pickle.load(open(OSM, 'rb')) if os.path.exists(OSM) else []
PIECE = 250.0

# the baked ground, as the page has it (metres above the datum), to stand everything on
_h = gzip.open(OUT + '/height.bin.gz').read(); GH_, GW_ = (TY1 - TY0 + 1) * 32 + 1, (TX1 - TX0 + 1) * 32 + 1
if _h[:4] == b'LBH2':
    _n = GH_ * GW_; _z = np.frombuffer(_h, 'u1', _n, 4).astype('i4') | (np.frombuffer(_h, 'u1', _n, 4 + _n).astype('i4') << 8)
    _d = ((_z >> 1) ^ -(_z & 1)).astype('i2').astype('i4')
    HG = np.cumsum(np.cumsum(_d).astype('i2').astype('i4').reshape(GH_, GW_), axis=1).astype('i2') / 16
else:
    HG = np.frombuffer(_h, '<i2').reshape(GH_, GW_) / 16
def ground(x, n):
    fx = np.clip((np.asarray(x) - GX0) / CELL, 0, GW_ - 1.001); fn = np.clip((np.asarray(n) - GN0) / CELL, 0, GH_ - 1.001)
    i, j = fx.astype(int), fn.astype(int); a, b = fx - i, fn - j
    return (HG[j, i] * (1 - a) + HG[j, i + 1] * a) * (1 - b) + (HG[j + 1, i] * (1 - a) + HG[j + 1, i + 1] * a) * b

def shape(f):
    g, p = to_local(shapely.geometry.shape(f['geometry'])), f.get('properties') or {}
    if g.geom_type in ('LineString', 'MultiLineString'): g = g.buffer(float(p.get('width') or 8) / 2, cap_style='flat')
    elif g.geom_type in ('Point', 'MultiPoint'): g = g.buffer(float(p.get('size') or 2) / 2, cap_style='square')
    return g if g.is_valid else g.buffer(0)

def pieces(g):
    x0, n0, x1, n1 = g.bounds
    if max(x1 - x0, n1 - n0) <= PIECE * 1.5: yield from (p for p in shapely.get_parts(g) if p.area > 0.5); return
    for gx in np.arange(np.floor(x0 / PIECE) * PIECE, x1, PIECE):
        for gn in np.arange(np.floor(n0 / PIECE) * PIECE, n1, PIECE):
            for p in shapely.get_parts(g.intersection(box(gx, gn, gx + PIECE, gn + PIECE))):
                if p.geom_type == 'Polygon' and p.area > 0.5: yield p

def solid(p, y0, y1):
    """walls, roof and, for a deck, an underside: vertices as (x east, y up, z south) and triangle indices"""
    p = shapely.geometry.polygon.orient(p.simplify(0.3))
    rings = [np.asarray(p.exterior.coords)[:-1, :2]] + [np.asarray(r.coords)[:-1, :2] for r in p.interiors]
    V, I, n = [], [], 0
    for r in rings:
        k = len(r); a = np.arange(k); j = (a + 1) % k
        V += [np.column_stack([r[:, 0], np.full(k, y0), -r[:, 1]]), np.column_stack([r[:, 0], np.full(k, y1), -r[:, 1]])]
        I.append(np.column_stack([n + a, n + j, n + k + a, n + j, n + k + j, n + k + a]).ravel()); n += 2 * k
    flat = np.concatenate(rings); t = earcut.triangulate_float64(flat, np.cumsum([len(r) for r in rings]).astype('u4'))
    for y in (y0, y1):
        V.append(np.column_stack([flat[:, 0], np.full(len(flat), y), -flat[:, 1]])); I.append(t + n); n += len(flat)
    return np.concatenate(V), np.concatenate(I)

P, I, ST, models, nv = [], [], [], [], 0
def model(name, s, p, y0, y1, card):
    v, i = solid(p, y0, y1); x0, n0, x1, n1 = p.bounds; put(name, s, v, i, (x0, n0, x1, n1, y0, y1), card)
def put(name, s, v, i, bb, card):
    global nv
    P.append(v.astype('<f4')); I.append((i + nv).astype('<u4')); ST.append(np.full(len(v), s, '<f4')); nv += len(v)
    x0, n0, x1, n1, y0, y1 = bb
    models.append({'n': name, 's': s, 'b': [round(x0, 1), round(-n1, 1), round(x1, 1), round(-n0, 1), round(y0, 1), round(y1, 1)], 'p': card})

for f in GJ['features']:
    pr = f.get('properties') or {}
    if pr.get('top') is None or not f.get('geometry'): continue
    s = 1 if pr.get('status') == 'construction' else 0; base, top = float(pr.get('base') or 0), float(pr['top'])
    link = pr.get('link') if str(pr.get('link') or '').startswith('https://') else None
    for p in pieces(shape(f)):
        c = np.asarray(p.exterior.coords)[:, :2]; gz = ground(c[:, 0], c[:, 1])
        # a deck keeps level over its piece; what stands on the ground reaches below its lowest corner
        y0 = float(gz.mean()) + base if base > 0 else float(gz.min()) - 2; y1 = (float(gz.mean()) if base > 0 else float(gz.max())) + top
        model(pr.get('name') or pr.get('project') or 'Project', s, p, y0, y1, [pr.get('project') or pr.get('name') or '', pr.get('state') or '', link, None, None, None])
# what OpenStreetMap marks as being built, unless future.geojson already draws it
drawn = shapely.union_all([shape(f) for f in GJ['features'] if f.get('geometry')]) if GJ['features'] else None
for r in RISING:
    for q, y0, y1 in r['parts']:
        for p in shapely.get_parts(q):
            if p.geom_type != 'Polygon' or p.area < 1 or (drawn is not None and p.intersection(drawn).area > 0.5 * p.area): continue
            model(r['n'], 1, p, y0 - 2, y1, [r['n'], 'Under construction (OpenStreetMap)', None, None, None, None])
    # shapes already built (a cableway's pylons and ropes, aerial.py), in (x, n, z): gathered into pieces of the grid
    cells = {}
    for v, i in r.get('mesh', ()):
        m = v.mean(0); cells.setdefault((int(m[0] // PIECE), int(m[1] // PIECE)), []).append((v, i))
    for parts in cells.values():
        V, F, o = [], [], 0
        for v, i in parts: V.append(v); F.append(i + o); o += len(v)
        V = np.concatenate(V); F = np.concatenate(F)
        put(r['n'], 1, np.column_stack([V[:, 0], V[:, 2], -V[:, 1]]), F, (V[:, 0].min(), V[:, 1].min(), V[:, 0].max(), V[:, 1].max(), V[:, 2].min(), V[:, 2].max()),
            [r['n'], 'Under construction (OpenStreetMap)', None, None, None, None])

os.makedirs(f'{OUT}/future', exist_ok=True)
if not models: sys.exit(0)
P, I, ST = np.concatenate(P), np.concatenate(I), np.concatenate(ST)
body = gzip.compress(struct.pack('<4sII', b'LBF2', len(P), len(I)) + P.tobytes() + I.tobytes() + ST.tobytes(), 9, mtime=0)
open(f'{OUT}/future/mesh.bin.gz', 'wb').write(body)
credit = '; '.join(c for c in (GJ.get('credit'), 'OpenStreetMap contributors, for buildings under construction' if RISING else '') if c)
meta = {'v': hashlib.sha256(body).hexdigest()[:10], 'built': time.strftime('%Y-%m-%d'), 'credit': credit, 'models': models}
json.dump(meta, open(f'{OUT}/future/meta.json', 'w'), separators=(',', ':'), ensure_ascii=False)
print('future:', len(models), 'pieces,', sum(m['s'] for m in models), 'under construction |', len(P), 'vertices |', len(body) >> 10, 'kB')
