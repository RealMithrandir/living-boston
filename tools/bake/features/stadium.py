"""Stadiums, arenas and grandstands. bake.py calls in here once per building, and gets anything else back unchanged."""
import re
import numpy as np
import shapely
from shapely import STRtree
from shapely.geometry import MultiPolygon, Polygon

VENUES = ('stadium', 'arena', 'grandstand')
INDOOR = re.compile(r'\b(dome|arena|forum|indoor|aquatics|velodrome|velopark)\b', re.I)
CLEAR_ROOF, METAL = ('glass', 10), ('modern', 11)  # style and tint, drawn by web/src/engine/buildings.ts
RIM_DEPTH = 7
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
    global bake, POINTS, PARTS, HEIGHTS, FIELDS, PITCHES, HOSTS, COVERED, RIMS
    bake = host
    POINTS = Index([(shapely.Point(x, y), name) for x, y, _, kind, name, *_ in bake.L.get('poi', []) if kind == 'stadium' and name])
    PARTS = Index(bake.L.get('part', []))
    HEIGHTS = mapped_heights()
    FIELDS = Index([(p, kind, name or '') for g, kind, name, _ in bake.L['area'] if kind in ('pitch', 'campus') for p in bake.polys(g) if p.area > 200])
    COVERED = covered_stadiums(); RIMS = {rim: k for k, rim in COVERED.items()}
    PITCHES = Index([(hole, j) for j, hole in enumerate(bowl_openings())])
    HOSTS = Index([(bake.bg[k], k) for k in range(len(bake.rows)) if is_venue(k)])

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
    if not is_venue(k) or k in COVERED or bake.rows[k][5] == 'grandstand' or is_indoor(k, name): return g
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

# ------------------------------------------------------------------ roofs and parts
def openings(g): return shapely.union_all([Polygon(ring) for p in bake.polys(g) for ring in p.interiors])

def host_of(k):
    """The stadium that a roof covers, or None."""
    g = bake.bg[k]
    if bake.rows[k][5] != 'roof': return None
    area, host = max([(under.intersection(g).area, j) for under, j in HOSTS.touching(g)], default=(0, None))
    return None if area < 0.25 * g.area else host

def belongs(k):
    """Whether a building is a venue or the roof of one."""
    return is_venue(k) or k in RIMS or host_of(k) is not None

def seat_roof(k, g, h):
    """Rest a roof that covers a stadium on top of it, clear of the field. Returns shape, underside and top."""
    if k in RIMS:
        top = venue_height(RIMS[k], float(bake.rows[RIMS[k]][0] or 0)) + 1.5
        return g, top - RIM_DEPTH, top
    host = host_of(k)
    if host is None: return g, 0.0, h
    base = venue_height(host, float(bake.rows[host][0] or 0)) or max(0.0, h - 1.6)
    clear = g.difference(openings(bake.bg[host]))
    return (g if clear.is_empty else clear), base, max(h, base + 1.6)

def parts(k, g, h):
    """The mapped parts of a venue, as polygon, name, underside, top and look (None: like the building). Skips parts that
    are most of the building."""
    if not is_venue(k): return
    if k in COVERED:  # everything mapped inside is under the glass; only the outline of the field shows, as a seam in it
        for p in bake.polys(g):
            field = field_inside(p, bake.rows[k][7] or venue_name(k))
            if field is None: continue
            for seam in bake.polys(field.boundary.buffer(1.6).intersection(p)): yield seam, '', h, h + 0.5, METAL
        return
    hole = openings(g)
    for part, tags in PARTS.touching(g):
        roof = tags.get('building:part') == 'roof'
        if part.area > 0.55 * bake.BAREA[k]: continue
        if not hole.is_empty:
            if roof: continue  # mapped with straight edges that would cross the field
            part = part.difference(hole)
        if g.intersection(part).area < 20: continue
        levels = bake.parse_num(tags.get('building:levels'))
        top = bake.parse_num(tags.get('height')) or (levels * 3.2 + 1.2 if levels else 0)
        base = bake.parse_num(tags.get('min_height')) or (h if roof else 0.0)
        if top <= 2: top = h + 6 if roof else h
        for p in bake.polys(part): yield p, tags.get('name') or '', base, top if top > base else base + 4, None

# ------------------------------------------------------------------ covered stadiums
def covered_stadiums():
    """Stadiums that exactly fill the hole in a mapped roof, by row, with the row of that roof. The roof is then only
    the rim, and what it surrounds is a clear roof over the field, not an open bowl."""
    out = {}
    venues = Index([(bake.bg[k], k) for k in range(len(bake.rows)) if is_venue(k) and bake.BAREA[k] >= 8000])
    for j, row in enumerate(bake.rows):
        if row[5] != 'roof': continue
        for hole in [Polygon(ring) for p in bake.polys(bake.bg[j]) for ring in p.interiors]:
            for g, k in venues.touching(hole):
                if g.intersection(hole).area > 0.95 * max(g.area, hole.area): out[k] = j
    return out

def look(k):
    """Style and tint for a covered stadium and its rim."""
    return CLEAR_ROOF if k in COVERED else METAL if k in RIMS else None
