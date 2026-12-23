"""A stadium as terraces rising from its pitch, rather than a solid block: shared by bake.py (the city) and future.py.

OpenStreetMap draws a stadium as its outline, sometimes with the pitch as a hole in it. The opening is that hole, else the
pitch mapped inside it, widened a little for its margins, else the outline drawn in to three fifths of its size. The stands
between opening and outline are cut into tiers, each standing from the ground to its own height, lowest at the pitch."""
import shapely
from shapely import affinity
from shapely.geometry import Polygon

TIERS = 4
DEFAULT_TOP = 24.0   # metres, for a stadium with no height recorded


def opening(foot: Polygon, pitches=()) -> Polygon | None:
    """the open middle of a stadium's outline"""
    if foot.interiors:
        return max((Polygon(r) for r in foot.interiors), key=lambda p: p.area)
    shell = Polygon(foot.exterior)
    inside = [p for p in pitches if p.intersection(shell).area > 0.6 * p.area and p.area < 0.8 * shell.area]
    if inside:
        o = max(inside, key=lambda p: p.area).buffer(8, join_style='mitre').intersection(shell)
        if o.area < 0.85 * shell.area: return o
    return affinity.scale(shell, 0.6, 0.6, origin='centroid')


def stands(foot: Polygon, pitches=(), top: float = DEFAULT_TOP):
    """[(polygon, height above the ground)] for the stadium's tiers, innermost and lowest first; [] if it has no room for them"""
    shell = Polygon(foot.exterior); hole = opening(foot, pitches)
    if hole is None or hole.is_empty: return []
    ring = shell.difference(hole)
    if ring.area < 0.1 * shell.area: return []
    # the stands' depth, from their area and the length of their two edges
    depth = 2 * ring.area / (shell.exterior.length + hole.exterior.length)
    out = []
    for i in range(TIERS):
        tier = ring.difference(hole.buffer(depth * i / TIERS)) if i else ring
        tier = tier if tier.is_valid else tier.buffer(0)
        if tier.area > 1: out.append((tier, top * (0.3 + 0.7 * (i + 1) / TIERS)))
    return out
