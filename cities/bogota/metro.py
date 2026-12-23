"""Bogota's metro lines, from the Empresa Metro de Bogota's geographic repository, as cities/bogota/future.geojson.
  .geo/venv-world/bin/python cities/bogota/metro.py      then npm run bake (its last step, tools/bake/future.py, reads it)

https://www.metrodebogota.gov.co/repositorio-geografico publishes shapefiles in Bogota's local grid (MAGNA-SIRGAS, plano
cartesiano Bogota): Line 1's centreline, viaduct and stations, and Line 2's centreline and stations, which the company marks
as subject to the concessionaire's detailed studies. The files give footprints, not heights: the heights below are
approximate, so the forms are schematic. Line 1 runs on a viaduct; Line 2 is planned underground, so its route is drawn
as a low ribbon on the surface, with a low block at each station. Delete .geo/bogota/metro to fetch the files again."""
import json, os, ssl, sys, time, urllib.error, urllib.request, zipfile
import duckdb, numpy as np, shapely
from shapely.geometry import MultiPoint, mapping, shape
from rasterio.crs import CRS
from rasterio.warp import transform_geom

HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(os.path.dirname(HERE))
os.environ['CITY'] = 'bogota'; sys.path.insert(0, os.path.join(ROOT, 'tools', 'bake'))
from geo import fwd, inv  # noqa: E402

CACHE = os.path.join(ROOT, '.geo', 'bogota', 'metro')
BASE = 'https://www.metrodebogota.gov.co/sites/default/files/'
PAGE = 'https://www.metrodebogota.gov.co/repositorio-geografico'

# approximate heights above the street, metres
DECK_TOP, DECK_DEPTH = 14.0, 2.6           # Line 1's viaduct: the top of its deck, and the deck's depth
PIER_EVERY, PIER_SIZE = 40.0, 2.4          # its columns, along the centreline
STATION_BASE, STATION_TOP = 8.0, 22.0      # Line 1's stations, carried on the viaduct
L2_WIDTH, L2_TOP, L2_STATION_TOP = 10.0, 0.6, 4.0

L1 = {'project': 'Primera Línea del Metro de Bogotá', 'state': 'En construcción', 'status': 'construction', 'link': PAGE}
L2 = {'project': 'Segunda Línea del Metro de Bogotá', 'state': 'En estructuración, sujeta a los estudios de detalle del concesionario', 'status': 'approved', 'link': PAGE}

def fetch(name):
    """the zip, kept in .geo; the site's certificate chain is incomplete, so it is fetched without verifying it"""
    os.makedirs(CACHE, exist_ok=True); p = os.path.join(CACHE, name + '.zip')
    if not os.path.exists(p):
        ctx = ssl.create_default_context(); ctx.check_hostname = False; ctx.verify_mode = ssl.CERT_NONE
        req = urllib.request.Request(BASE + name + '.zip', headers={'User-Agent': 'open-data-client/1.0'})
        for k in range(6):
            # the server answers 500 now and then, for the same file it serves a moment later
            try: data = urllib.request.urlopen(req, timeout=120, context=ctx).read(); break
            except urllib.error.HTTPError as e:
                if k == 5 or e.code < 500: raise
                time.sleep(2 + 3 * k)
        open(p, 'wb').write(data)
    return p

con = duckdb.connect(); con.execute('install spatial; load spatial')
def layer(name):
    """the layer's rows: (attributes, shapely geometry in longitude and latitude)"""
    d = os.path.join(CACHE, name); os.makedirs(d, exist_ok=True)
    with zipfile.ZipFile(fetch(name)) as z:
        for m in z.namelist():
            # only the shapefile's own parts, flattened into one folder of ours
            if not m.endswith('/') and os.path.splitext(m)[1].lower() in ('.shp', '.shx', '.dbf', '.prj', '.cpg'):
                open(os.path.join(d, os.path.basename(m)), 'wb').write(z.read(m))
    shp = next(os.path.join(d, f) for f in os.listdir(d) if f.lower().endswith('.shp'))
    crs = CRS.from_wkt(open(shp[:-4] + '.prj').read())
    r = con.execute("select *, st_asgeojson(geom) gj from st_read(?)", [shp]); cols = [c[0] for c in r.description]
    for row in r.fetchall():
        rec = dict(zip(cols, row)); g = shape(transform_geom(crs, 'EPSG:4326', json.loads(rec.pop('gj')))); rec.pop('geom', None)
        yield rec, shapely.force_2d(g)

feats = []
def add(g, **p): feats.append({'type': 'Feature', 'properties': p, 'geometry': mapping(g)})
def local(g): return shapely.transform(g, lambda c: np.column_stack(fwd(c[:, 0], c[:, 1])))
def lonlat(g): return shapely.transform(g, lambda c: np.column_stack(inv(c[:, 0], c[:, 1])))

# Line 1: the viaduct's deck on columns along the centreline, and the stations it carries
for _, g in layer('Viaducto_PLMB'): add(g, name='Viaducto de la Primera Línea del Metro', base=DECK_TOP - DECK_DEPTH, top=DECK_TOP, **L1)
axis = [local(g) for _, g in layer('Trazado_PLMB')]
piers = [p for a in axis for part in shapely.get_parts(a) for p in (part.interpolate(d) for d in np.arange(PIER_EVERY / 2, part.length, PIER_EVERY))]
add(lonlat(MultiPoint(piers)), name='Columnas del viaducto de la Primera Línea', size=PIER_SIZE, top=DECK_TOP - DECK_DEPTH, **L1)
n1 = 0
for rec, g in layer('Estaciones_PLMB'):
    name = str(rec.get('RefName') or rec.get('NOMBRE') or '').rsplit('-', 1)[0].strip()
    add(g, name=f'Estación {name}, Primera Línea del Metro' if name else 'Estación de la Primera Línea del Metro', base=STATION_BASE, top=STATION_TOP, **L1); n1 += 1

# Line 2: planned underground, so drawn on the surface
for _, g in layer('Trazado_L2MB'): add(g, name='Trazado de la Segunda Línea del Metro (subterránea)', width=L2_WIDTH, top=L2_TOP, **L2)
n2 = 0
for rec, g in layer('Estaciones_L2MB'):
    num = str(rec.get('NUMERO') or '').lstrip('0')
    add(g, name=f'Estación {num} de la Segunda Línea del Metro (nombre por definir)', top=L2_STATION_TOP, **L2); n2 += 1

out = {'type': 'FeatureCollection', 'credit': 'Empresa Metro de Bogotá, repositorio geográfico (forma esquemática, alturas aproximadas)', 'features': feats}
json.dump(out, open(os.path.join(HERE, 'future.geojson'), 'w', encoding='utf8'), ensure_ascii=False, separators=(',', ':'))
print(f'future.geojson: Line 1 viaduct, {len(piers)} columns, {n1} stations; Line 2 route, {n2} stations')
