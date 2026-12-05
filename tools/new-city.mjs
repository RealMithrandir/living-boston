// Start a new city:  npm run new-city -- <id> "<Name>" <lat> <lon> [half-width in km, default 14]
//   npm run new-city -- seattle "Seattle" 47.6062 -122.3321
// Writes cities/<id>/city.json and bake.json. The nearest airport with scheduled flights and its runway ends are
// looked up in OurAirports (public domain), and the time zone and OpenStreetMap extract are guessed; check them all.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const [id, name, la, lo, half = '14'] = process.argv.slice(2), lat = +la, lon = +lo, km = +half;
const fail = (m) => { console.error(m); process.exit(1); };
if (!id || !name || !Number.isFinite(lat) || !Number.isFinite(lon)) fail('usage: npm run new-city -- <id> "<Name>" <lat> <lon> [half-width km]');
if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) fail('the id is the folder name: lowercase letters, digits and hyphens');
if (!(lat >= -85 && lat <= 85 && lon >= -180 && lon <= 180 && km >= 2 && km <= 60)) fail('latitude, longitude or size out of range (size is 2 to 60 km)');
const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'cities', id);
if (existsSync(join(dir, 'city.json'))) fail(`cities/${id}/city.json already exists`);

const UA = { 'user-agent': 'open-data-client/1.0' }, r4 = (v) => +v.toFixed(4);
const dLat = km / 111.2, dLon = km / (111.32 * Math.cos((lat * Math.PI) / 180));
const dist = (a, b, c, d) => Math.hypot((a - c) * 111.2, (b - d) * 111.32 * Math.cos((a * Math.PI) / 180));
/** One CSV line into fields, quotes honoured. */
const cells = (l) => { const o = []; let c = '', q = false; for (let i = 0; i < l.length; i++) { const ch = l[i]; if (q) { if (ch === '"' && l[i + 1] === '"') { c += '"'; i++; } else if (ch === '"') q = false; else c += ch; } else if (ch === '"') q = true; else if (ch === ',') { o.push(c); c = ''; } else c += ch; } o.push(c); return o; };
async function table(file) {
  const res = await fetch('https://davidmegginson.github.io/ourairports-data/' + file, { headers: UA }); if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
  const [head, ...rows] = (await res.text()).split(/\r?\n/).filter(Boolean), keys = cells(head);
  return rows.map((l) => { const v = cells(l); return Object.fromEntries(keys.map((k, i) => [k, v[i]])); });
}

let airport, note = [];
try {
  const near = (await table('airports.csv')).filter((a) => ['large_airport', 'medium_airport'].includes(a.type) && a.scheduled_service === 'yes' && (a.icao_code || a.gps_code))
    .map((a) => ({ a, d: dist(lat, lon, +a.latitude_deg, +a.longitude_deg) })).filter((x) => x.d < 80).sort((x, y) => (x.a.type === y.a.type ? x.d - y.d : x.a.type === 'large_airport' ? -1 : 1));
  if (near.length) {
    const a = near[0].a, icao = a.icao_code || a.gps_code;
    const runways = (await table('runways.csv')).filter((r) => r.airport_ident === a.ident && r.closed !== '1' && r.le_latitude_deg && r.he_latitude_deg)
      .map((r) => [r.le_ident, +r.le_latitude_deg, +r.le_longitude_deg, r.he_ident, +r.he_latitude_deg, +r.he_longitude_deg]);
    airport = { icao, iata: a.iata_code || icao, name: a.name.replace(/ (International )?Airport$/, ''), lat: r4(+a.latitude_deg), lon: r4(+a.longitude_deg), groundM: Math.round((+a.elevation_ft || 0) * 0.3048), geoidM: 0, runways };
    note.push(`airport: ${a.name} (${icao}), ${Math.round(near[0].d)} km away, ${runways.length} runways. "geoidM" is 0: look up the geoid height there for exact aircraft heights.`);
  } else note.push('no airport with scheduled flights within 80 km: aircraft are still drawn, without runway use.');
} catch (e) { note.push(`the airport lookup failed (${e.message}); add "airport" by hand or leave it out.`); }

let tz = 'UTC';
try { const j = await (await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m&timezone=auto`, { headers: UA })).json(); if (j.timezone) tz = j.timezone; } catch { note.push('the time zone lookup failed: set "tz" by hand.'); }

const bounds = { south: r4(lat - dLat), west: r4(lon - dLon), north: r4(lat + dLat), east: r4(lon + dLon) };
if (airport && !(airport.lat > bounds.south && airport.lat < bounds.north && airport.lon > bounds.west && airport.lon < bounds.east)) note.push('the airport is outside the bounds: widen them if you want it drawn.');
const city = {
  v: 1, id, name, title: `Living ${name}`, region: name,
  description: `A living, real-time miniature of ${name}: what moves there, drawn where it really is.`,
  tz, center: { lat: r4(lat), lon: r4(lon) }, bounds,
  air: { lat: +(airport?.lat ?? lat).toFixed(2), lon: +(airport?.lon ?? lon).toFixed(2), nm: 40 },
  ...(airport ? { airport } : {}),
  view: { open: { x: 0, z: 600, dist: 5200, az: 20, tilt: 30 }, openPhone: { x: 0, z: 600, dist: 6800, az: 20, tilt: 32 } },
  places: [['Centre', { x: 0, z: 0, dist: 4500, az: 20, tilt: 36 }], ['Whole city', { x: 0, z: 0, dist: Math.round(km * 2200), az: 0, tilt: 50 }]],
  text: { standing: 'An independent experiment. Not affiliated with or endorsed by any data provider. Not for navigation, safety or travel decisions.' },
};
mkdirSync(dir, { recursive: true });
// short lists of numbers and names read better on one line
const tidy = (o) => JSON.stringify(o, null, 2).replace(/\[\n\s+([^[\]{}]*?)\n\s+\]/g, (_, body) => '[' + body.replace(/\n\s+/g, ' ') + ']').replace(/\{\n\s+("(?:lat|x|south)"[^{}[\]]*?)\n\s+\}/g, (_, body) => '{ ' + body.replace(/\n\s+/g, ' ') + ' }');
writeFileSync(join(dir, 'city.json'), tidy(city) + '\n');
writeFileSync(join(dir, 'bake.json'), JSON.stringify({ osm: 'https://download.geofabrik.de/REGION-latest.osm.pbf', gtfs: [] }, null, 2) + '\n');
console.log(`cities/${id}/ written: ${bounds.south}..${bounds.north} N, ${bounds.west}..${bounds.east} E, time zone ${tz}`);
for (const n of note) console.log(' - ' + n);
console.log(` - bake.json: put the address of an OpenStreetMap extract that covers the place in "osm" (download.geofabrik.de lists them by region).`);
console.log(`next: CITY=${id} npm run bake, then CITY=${id} npm run dev. The guide is docs/NEW_CITY.md.`);
