"""Aerial cableways (gondolas, cable cars, chair lifts) from OpenStreetMap, in three dimensions: pylons standing on the
ground, two ropes slung between them with a little sag, and cabins hanging from the ropes.

OpenStreetMap draws a cableway as a line whose nodes are its pylons and stations (osm_extract.py lists both by position).
It rarely says how tall a pylon is, so the rope's height comes from the ground: it leaves each station about 8 m up, and a
pylon is as tall as its tag says or tall enough that the rope clears the slope below by CLEAR metres, whichever is more.

  cableways(L, height) -> one dict per line: {'name', 'kind', 'soon' (being built), 'items': [(V, I, tint, role), ...]}
V holds vertices as (x east, n north, z up) in metres, I triangle indices with outward faces, role 'pylon', 'rope' or
'cabin'. bake.py puts what runs today into the building tiles; future.py draws what is being built with the city to come."""
import math
import numpy as np, shapely

#            rope gauge, pylon height, cabin spacing (0: two big cabins), rope clearance above the ground
KIND = {'gondola': (5.6, 22.0, 72.0, 11.0), 'mixed_lift': (5.6, 22.0, 72.0, 11.0), 'cable_car': (8.0, 30.0, 0.0, 8.0), 'chair_lift': (4.6, 11.0, -1, 6.0)}
STATION_Z = 8.0                    # where the rope enters a station, metres above the ground
SAG = 0.018                        # of the span, at its middle
STEP = 10.0                        # rope pieces, metres
LONG = 450.0                       # metres; a cable car's spans can be longer, and keep what is mapped
ROPE = 0.42                        # rope thickness, metres: thicker than steel, so it holds together at a distance

FACES = ((0, 1, 3, 2), (4, 5, 7, 6), (0, 1, 5, 4), (2, 3, 7, 6), (0, 2, 6, 4), (1, 3, 7, 5))
def hexa(C):
    """eight corners (bit 0, 1, 2 pick the side along each of three axes) -> vertices and outward triangles"""
    C = np.asarray(C, float); mid = C.mean(0); I = []
    for a, b, c, d in FACES:
        out = np.dot(np.cross(C[b] - C[a], C[c] - C[a]), C[[a, b, c, d]].mean(0) - mid) > 0
        I += [a, b, c, a, c, d] if out else [a, c, b, a, d, c]
    return C, np.array(I)

def beam(p0, p1, w, h):
    """a bar from p0 to p1, w wide (level) and h tall"""
    p0, p1 = np.asarray(p0, float), np.asarray(p1, float); d = p1[:2] - p0[:2]; L = math.hypot(*d) or 1.0
    s = np.array([-d[1] / L * w / 2, d[0] / L * w / 2, 0.0]); u = np.array([0.0, 0.0, h / 2])
    return hexa([(p1 if i & 1 else p0) + (s if i & 2 else -s) + (u if i & 4 else -u) for i in range(8)])

def post(x, n, z0, z1, w0, w1, a, b=None):
    """an upright block from z0 to z1, w0 across at the bottom and w1 at the top, its sides along unit vector a"""
    a = np.asarray(a, float); b = np.array([-a[1], a[0]]) if b is None else np.asarray(b, float)
    C = []
    for i in range(8):
        w = (w1 if i & 4 else w0) / 2; q = np.array([x, n]) + a * (w if i & 1 else -w) + b * (w if i & 2 else -w)
        C.append([q[0], q[1], z1 if i & 4 else z0])
    return hexa(C)

def num(s):
    try: return float(str(s).split()[0].replace(',', '.'))
    except (ValueError, IndexError): return None

def cableways(L, height):
    pyl = np.array([(x, n) for x, n, h in L.get('pylon', [])]).reshape(-1, 2); pyh = [num(h) for x, n, h in L.get('pylon', [])]
    sta = np.array([(x, n) for x, n, nm in L.get('aerial_station', [])]).reshape(-1, 2)
    def near(P, x, n, r):
        if not len(P): return -1
        d = np.hypot(P[:, 0] - x, P[:, 1] - n); j = int(d.argmin()); return j if d[j] < r else -1
    out = []
    for g, kind, name, soon, ref in L.get('aerialway', []):
        if kind not in KIND or g.length < 40: continue
        gauge, H0, spacing, clear = KIND[kind]
        c = shapely.get_coordinates(g)[:, :2]; c = c[np.r_[True, np.hypot(*np.diff(c, axis=0).T) > 1.0]]
        if len(c) < 2: continue
        # the stations at its ends tell lines of one name apart, and name a line that has none
        ends = [L['aerial_station'][j][2] for j in (near(sta, *c[0], 120), near(sta, *c[-1], 120)) if j >= 0 and L['aerial_station'][j][2]]
        if len(ends) == 2: name = f"{name}: {ends[0]} – {ends[1]}" if name else f"{ends[0]} – {ends[1]}"
        # A station the line passes over with no node of its own gets a level run through it, 36 m long. A span longer than
        # LONG with no pylon mapped (often a line still being built) gets pylons spread evenly along it.
        cc, cs = [c[0]], [True]
        for a, b in zip(c[:-1], c[1:]):
            ln = math.hypot(*(b - a)); u = (b - a) / ln; stops = []
            for x, n in sta:
                f = float(np.dot((x, n) - a, u))
                if 30 < f < ln - 30 and abs(u[0] * (n - a[1]) - u[1] * (x - a[0])) < 40 and near(c, x, n, 30) < 0: stops += [f - 18, f + 18]
            marks = [0.0] + sorted(stops) + [ln]
            for j, (f0, f1) in enumerate(zip(marks[:-1], marks[1:])):
                m = int(math.ceil((f1 - f0) / 300)) if f1 - f0 > LONG and kind != 'cable_car' else 1
                cc += [a + u * (f0 + (f1 - f0) * q) for q in np.arange(1, m) / m]; cs += [False] * (m - 1)
                cc.append(a + u * f1); cs.append(j < len(marks) - 2)
        c = np.array(cc); k = len(c); cs[-1] = True
        gz = height(c[:, 0], c[:, 1]); station = np.zeros(k, bool); S = np.empty(k)
        for i, (x, n) in enumerate(c):
            j = near(pyl, x, n, 4)                                 # a mapped pylon is a pylon, however near a station
            station[i] = cs[i] or (j < 0 and near(sta, x, n, 30) >= 0)
            S[i] = gz[i] + (STATION_Z if station[i] else (pyh[j] if j >= 0 and pyh[j] else H0))
        span = np.hypot(*np.diff(c, axis=0).T)
        inside = station[:-1] & station[1:] & (span < 90)          # a run through a station: level, no sag
        def rope(i):
            m = max(2, int(math.ceil(span[i] / STEP)) + 1); t = np.linspace(0, 1, m)
            xy = c[i] + (c[i + 1] - c[i]) * t[:, None]; z = S[i] + (S[i + 1] - S[i]) * t
            if not inside[i]: z = z - SAG * span[i] * 4 * t * (1 - t)
            return t, xy, z, height(xy[:, 0], xy[:, 1])
        # raise pylons until the rope clears the slope below
        for _ in range(8):
            moved = False
            for i in range(k - 1):
                if inside[i]: continue
                t, xy, z, gs = rope(i)
                # the rope comes down to the station's height over its last 60 m
                d = np.minimum(t * span[i] if station[i] else np.inf, (1 - t) * span[i] if station[i + 1] else np.inf)
                lack = gs + clear - (clear - STATION_Z + 2) * np.clip(1 - d / 60, 0, 1) - z; j = int(lack.argmax())
                if lack[j] <= 0.5: continue
                ends = [(e, w) for e, w in ((i, 1 - t[j]), (i + 1, t[j])) if not station[e] and S[e] - gz[e] < 75]
                for e, w in ends: S[e] = min(gz[e] + 75, S[e] + lack[j] / max(w, 0.35) * (0.5 if len(ends) == 2 else 1)); moved = True
            if not moved: break
        items = []; along = 0.0; cabins = []
        for i in range(k - 1):
            t, xy, z, gs = rope(i); z = np.maximum(z, gs + 3)
            d = (c[i + 1] - c[i]) / max(span[i], 1e-6); side = np.array([-d[1], d[0]])
            for sgn in (-1, 1):
                q = xy + side * sgn * gauge / 2
                for a in range(len(t) - 1):
                    v, f = beam((*q[a], z[a]), (*q[a + 1], z[a + 1]), ROPE, ROPE); items.append((v, f, 0, 'rope'))
                # cabins, evenly along the whole line, kept off the pylons and out of the stations
                if spacing > 0 and not inside[i] and not soon:
                    s0 = (along + (0 if sgn < 0 else spacing / 2)) % spacing; s = spacing - s0 if s0 else 0.0
                    while s < span[i]:
                        if 14 < s < span[i] - 14: cabins.append((q, z, t, s / span[i], d))
                        s += spacing
            along += span[i]
        if spacing == 0 and not soon:                           # a cable car: two cabins, passing at the middle
            tot = span.sum(); acc = np.r_[0, np.cumsum(span)]
            for f, sgn in ((0.3, -1), (0.7, 1)):
                i = min(int(np.searchsorted(acc, f * tot)) - 1, k - 2); i = max(i, 0)
                t, xy, z, gs = rope(i); z = np.maximum(z, gs + 3); d = (c[i + 1] - c[i]) / max(span[i], 1e-6)
                cabins.append((xy + np.array([-d[1], d[0]]) * sgn * gauge / 2, z, t, (f * tot - acc[i]) / max(span[i], 1e-6), d))
        big = spacing == 0
        for q, z, t, f, d in cabins:
            x, n = np.interp(f, t, q[:, 0]), np.interp(f, t, q[:, 1]); zc = float(np.interp(f, t, z))
            w, hh, drop = (3.6, 2.9, 2.4) if big else (2.1, 2.3, 1.7)
            v, i_ = post(x, n, zc - drop - hh, zc - drop, w, w * .92, d); items.append((v, i_, 9, 'cabin'))
            v, i_ = post(x, n, zc - drop, zc + ROPE / 2, .16, .16, d); items.append((v, i_, 0, 'cabin'))
        for i in range(1, k - 1):                                  # pylons, square to the bisector of their two spans
            if station[i]: continue
            a = c[i + 1] - c[i - 1]; a = a / (np.linalg.norm(a) or 1.0); top = S[i]
            v, f = post(*c[i], gz[i] - 1.5, top + 0.9, 2.6 if top - gz[i] > 30 else 2.0, 1.1, a); items.append((v, f, 9, 'pylon'))
            across = np.array([-a[1], a[0]]) * (gauge / 2 + 0.9)
            v, f = beam((*(c[i] - across), top + 0.5), (*(c[i] + across), top + 0.5), 1.0, 0.9); items.append((v, f, 9, 'pylon'))
        out.append({'name': name or ref or {'cable_car': 'Cable car', 'chair_lift': 'Chair lift'}.get(kind, 'Gondola'), 'kind': kind, 'soon': bool(soon), 'items': items,
                    'pylons': int((~station[1:-1]).sum()), 'top': float((S - gz)[1:-1][~station[1:-1]].max()) if k > 2 and (~station[1:-1]).any() else 0.0})
    return out
