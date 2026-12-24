"""Cuts far stadiums at the edges of their 4 km tile.

Far tiles store points as int16 at 1/16 m, which reaches 48 m past the edge of the tile. Whatever stuck out further
was squashed onto that line, so a stadium on an edge got a straight wall across it."""
import collections, math
import numpy as np

SIZE = 4000

def cut(poly, axis, bound, sign):
    """The part of a convex polygon on one side of a line."""
    out = []
    for p, q in zip(poly[-1:] + poly[:-1], poly):
        a, b = sign * (p[axis] - bound), sign * (q[axis] - bound)
        if (a >= 0) != (b >= 0): out.append(p + (q - p) * (a / (a - b)))
        if b >= 0: out.append(q)
    return out

def cut_mesh(v, idx, x0, n0):
    """The part of a mesh inside one tile, as new vertices and triangles."""
    points, tris = [], []
    for tri in np.asarray(idx).reshape(-1, 3):
        poly = [v[j] for j in tri]
        for axis, low in ((0, x0), (1, n0)):
            poly = cut(cut(poly, axis, low, 1), axis, low + SIZE, -1)
        first = len(points); points += poly
        for j in range(1, len(poly) - 1): tris += [first, first + j, first + j + 1]
    return np.array(points).reshape(-1, 3), np.array(tris, 'i8')

def split(far):
    """Shares each stadium out between the far tiles it touches. Every other building is passed on as it is."""
    out = collections.defaultdict(list)
    for tile, items in far.items():
        for *item, venue in items:
            if not venue: out[tile].append(item); continue
            v, z0, sty, rnd, idx, *rest = item
            (tx0, ty0), (tx1, ty1) = np.floor(v[:, :2].min(0) / SIZE).astype(int), np.floor(v[:, :2].max(0) / SIZE).astype(int)
            for tx in range(tx0, tx1 + 1):
                for ty in range(ty0, ty1 + 1):
                    points, tris = cut_mesh(v, idx, tx * SIZE, ty * SIZE)
                    if len(tris): out[(tx, ty)].append((points, z0, sty, rnd, tris, *rest))
    return out
