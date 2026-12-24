"""Stadiums, arenas and grandstands. bake.py calls in here once per building, and gets anything else back unchanged."""
import re
import numpy as np
import shapely
from shapely import STRtree
from shapely.geometry import MultiPolygon, Polygon

VENUES = ('stadium', 'arena', 'grandstand')
INDOOR = re.compile(r'\b(dome|arena|forum|indoor|aquatics|velodrome|velopark)\b', re.I)
NAME_REACH = 90  # metres: the point that carries a stadium's name often marks its grounds

class Index:
    """Tuples that start with a shape, looked up by place."""
    def __init__(self, items):
        self.items = items
        self.tree = STRtree([item[0] for item in items]) if items else None
    def touching(self, g):
        return [self.items[j] for j in self.tree.query(g, predicate='intersects')] if self.items else []

bake = None

def prepare(host):
    """Index what the rules below look up. host is the running bake module, once its buildings are loaded."""
    global bake, POINTS, PARTS, HEIGHTS, FIELDS, PITCHES
    bake = host
    POINTS = Index([(shapely.Point(x, y), name) for x, y, _, kind, name, *_ in bake.L.get('poi', []) if kind == 'stadium' and name])
    PARTS = Index(bake.L.get('part', []))
    HEIGHTS = mapped_heights()
    FIELDS = Index([(p, kind, name or '') for g, kind, name, _ in bake.L['area'] if kind in ('pitch', 'campus') for p in bake.polys(g) if p.area > 200])
    PITCHES = Index([(hole, j) for j, hole in enumerate(bowl_openings())])

def is_venue(k): return bake.rows[k][5] in VENUES

# ------------------------------------------------------------------ name and height
def venue_name(k):
    """A name for an unnamed venue: the nearest stadium point, else its largest named part."""
    if not is_venue(k): return ''
    g = bake.bg[k]
    near = [(g.distance(point), name) for point, name in POINTS.touching(g.buffer(NAME_REACH))]
    if near: return min(near)[1]
    named = [(g.intersection(part).area, tags['name']) for part, tags in PARTS.touching(g) if tags.get('name')]
    return max(named)[1] if named else ''

def mapped_heights():
    """Heights entered in OpenStreetMap for the venue itself, by row. Overture mixes these with estimates."""
    tall = Index([(g, h) for g, _, _, height, *_ in bake.L.get('osm_building', []) if (h := bake.parse_num(height)) and h > 2])
    out = {}
    for k in range(len(bake.rows)):
        if not is_venue(k): continue
        g = bake.bg[k]
        shared = [(g.intersection(other).area, other.area, h) for other, h in tall.touching(g)]
        same = [(area, h) for area, whole, h in shared if area > 0.6 * max(g.area, whole)]
        if same: out[k] = max(same)[1]
    return out

def venue_height(k, h):
    """A height entered in OpenStreetMap wins. Any other is missing, or an estimate that often measures the field, so a
    large venue gets at least the usual height for its size: the median of the 271 stadiums and 228 grandstands this
    large that have a height in OpenStreetMap (worldwide, December 2026)."""
    if not is_venue(k): return h
    if k in HEIGHTS: return HEIGHTS[k]
    area = bake.BAREA[k]
    if bake.rows[k][5] == 'grandstand': return max(h, 12.0) if area >= 2000 else h
    if area >= 30000: return max(h, 36.0)
    return max(h, 22.0) if area >= 8000 else h

# ------------------------------------------------------------------ bowl and pitch
def is_indoor(k, name): return bake.rows[k][5] == 'arena' or bool(INDOOR.search(name))

def open_bowl(k, g, name):
    """Cut the field out of an outdoor stadium that is mapped as one solid outline."""
    if not is_venue(k) or bake.rows[k][5] == 'grandstand' or is_indoor(k, name): return g
    return MultiPolygon([cut_field(p, name) for p in bake.polys(g)])

def cut_field(p, name):
    """Only a field mapped inside counts: without one, this may be a single stand or a hall."""
    if p.interiors or p.area < 8000: return p
    field = field_inside(p, name)
    opening = fit_opening(p, field) if field is not None else None
    if opening is None: return p
    bowl = Polygon(p.exterior.coords, [opening.exterior.coords])
    return bowl if bowl.is_valid else p

def field_inside(p, name):
    """The largest field that is mostly inside and leaves room for stands. A campus must be named like a stadium."""
    found = []
    for field, kind, title in FIELDS.touching(p):
        if not 0.12 * p.area < field.area < 0.78 * p.area: continue
        if p.intersection(field).area < 0.85 * field.area: continue
        if kind == 'campus' and not (title and (title == name or re.search(r'stadium|ground|field', title, re.I))): continue
        found.append(field)
    return max(found, key=lambda f: f.area, default=None)

def fit_opening(p, field):
    """The hole to cut for a field. A field drawn out to the outer wall is shrunk until a ring of stands fits around it."""
    core = largest(field.intersection(p)); inside = p.buffer(-10)
    if core is None or core.area < 400: return None
    if inside.contains(core): return largest(core.buffer(-1.2))
    box = bake.obb(p); depth = float(np.clip((box[2] if box else 60) * 0.14, 16, 38))
    while depth >= 12:
        smaller = largest(core.buffer(-depth))
        if smaller is not None and 400 <= smaller.area <= 0.78 * p.area and inside.contains(smaller): return smaller
        depth -= 4
    return None

def largest(g): return max(bake.polys(g), key=lambda p: p.area, default=None)

def bowl_openings():
    """The opening of every large outdoor venue, mapped or cut."""
    for k in range(len(bake.rows)):
        if not is_venue(k) or bake.BAREA[k] < 8000: continue
        name = bake.rows[k][7] or venue_name(k)
        if is_indoor(k, name): continue
        for p in bake.polys(open_bowl(k, bake.bg[k], name)):
            for ring in p.interiors: yield Polygon(ring)

def paint_pitches(mesh, tile, cells, ct, height, land):
    """Paint the opening of each bowl on this ground tile as pitch."""
    for hole, j in PITCHES.touching(tile):
        q = shapely.intersection(hole, tile)
        if land is not None: q = shapely.intersection(q, land)
        bake.drape(mesh, q, cells, ct, bake.MAT['pitch'], height, rnd=j % 256)
