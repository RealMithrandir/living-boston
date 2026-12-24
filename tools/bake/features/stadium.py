"""Stadiums, arenas and grandstands. bake.py calls in here once per building, and gets anything else back unchanged."""
import shapely
from shapely import STRtree

VENUES = ('stadium', 'arena', 'grandstand')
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
    global bake, POINTS, PARTS, HEIGHTS
    bake = host
    POINTS = Index([(shapely.Point(x, y), name) for x, y, _, kind, name, *_ in bake.L.get('poi', []) if kind == 'stadium' and name])
    PARTS = Index(bake.L.get('part', []))
    HEIGHTS = mapped_heights()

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
