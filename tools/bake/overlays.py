"""A city's own lines and dots, from GeoJSON files it keeps, baked as switchable layers beside the tiles.
  overlays.py <OUT>     reads cities/<CITY>/overlays.json, writes <OUT>/o/meta.json and <OUT>/o/<id>.json.gz. Nothing without it.

overlays.json: {"overlays": [{"id", "name", "color" ("#rrggbb"), "group" (a layer group, "Streets" by default), "note",
"file" (GeoJSON in longitude and latitude, beside overlays.json), "dots" (true: a dot on each polygon too)}]}
Polygons are drawn by their outlines, lines as they are, points as dots. The engine draws them (web/src/live/overlays.ts)."""
import gzip, hashlib, json, os, sys, time
import numpy as np, shapely
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from geo import CITY_DIR, to_local

OUT = sys.argv[1]; CFG = os.path.join(CITY_DIR, 'overlays.json')
if not os.path.exists(CFG): sys.exit(0)
GROUPS = {'Moving', 'Harbor & sky', 'Streets', 'City life', 'Nature', 'Under the city', 'World'}
os.makedirs(f'{OUT}/o', exist_ok=True); LAYERS = []; H = hashlib.sha256()
for o in json.load(open(CFG, encoding='utf8'))['overlays']:
    gj = json.load(open(os.path.join(CITY_DIR, o['file']), encoding='utf8')); lines, dots = [], []
    for f in gj['features']:
        if not f.get('geometry'): continue
        g = to_local(shapely.geometry.shape(f['geometry'])).simplify(0.8)
        for p in shapely.get_parts(g):
            if p.geom_type == 'Polygon':
                rings = [p.exterior, *p.interiors]
                if o.get('dots'): r = p.representative_point(); dots += [round(r.x, 1), round(r.y, 1)]
            elif p.geom_type == 'LineString': rings = [p]
            elif p.geom_type == 'Point': dots += [round(p.x, 1), round(p.y, 1)]; continue
            else: continue
            for r in rings: lines.append([round(float(v), 1) for v in np.asarray(r.coords)[:, :2].ravel()])
    body = gzip.compress(json.dumps({'lines': lines, 'points': dots}, separators=(',', ':')).encode(), 9, mtime=0)
    open(f"{OUT}/o/{o['id']}.json.gz", 'wb').write(body); H.update(body)
    LAYERS.append({k: v for k, v in (('id', o['id']), ('name', o['name']), ('color', o.get('color', '#c9a23f')), ('group', o.get('group') if o.get('group') in GROUPS else 'Streets'), ('note', o.get('note'))) if v})
    print('overlay', o['id'], len(lines), 'lines', len(dots) // 2, 'dots', len(body) >> 10, 'kB', flush=True)
json.dump({'v': H.hexdigest()[:10], 'built': time.strftime('%Y-%m-%d'), 'overlays': LAYERS}, open(f'{OUT}/o/meta.json', 'w'), separators=(',', ':'), ensure_ascii=False)
