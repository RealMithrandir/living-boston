import { defineAdapter, ts, distM, plain, xmlAll, xmlText, bearing } from '../../../../server/src/core/adapter.ts';
import { CENTER, type CityEvent, type Entity } from '../../../../shared/model.ts';
import { readings } from '../env/_readings.ts';

const quakes = defineAdapter({
  id: 'usgs-earthquakes',
  intervalMs: 5 * 60e3,
  async poll(ctx) {
    const now = Date.now(), start = new Date(now - 14 * 864e5).toISOString().slice(0, 10);
    const [near, big] = await Promise.all([
      ctx.json(`https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&latitude=${CENTER.lat}&longitude=${CENTER.lon}&maxradiuskm=400&starttime=${start}&orderby=time&limit=100`),
      ctx.json('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/significant_week.geojson').catch(() => ({ features: [] })),
    ]);
    const ev = new Map<string, CityEvent>();
    for (const [f, local] of [...near.features.map((f: any) => [f, true]), ...big.features.map((f: any) => [f, false])] as [any, boolean][]) {
      const p = f.properties, [lon, lat, depth] = f.geometry.coordinates, t = ts(p.time); if (!t || ev.has(f.id) || (p.type !== 'earthquake' && !/quarry|explosion/.test(p.type))) continue;
      const km = Math.round(distM(lat, lon, CENTER.lat, CENTER.lon) / 1000); if (!local && p.mag < 6 && km > 1500) continue;
      ev.set(f.id, {
        id: 'usgs-earthquakes:' + f.id, kind: 'earthquake', source: 'usgs-earthquakes', title: `Magnitude ${(+p.mag).toFixed(1)} ${p.type === 'earthquake' ? 'earthquake' : p.type}, ${p.place}`,
        detail: `${km} km from Boston, ${Math.round(depth)} km deep.${p.felt ? ` ${p.felt} people reported feeling it.` : ''}`, lat, lon, place: p.place, t, start: t, severity: local ? (p.mag >= 3.5 ? 2 : p.mag >= 2.3 ? 1 : 0) : 0,
        basis: now - t < 2 * 864e5 ? 'observed' : 'historical', url: p.url, expires: t + (local ? 14 : 3) * 864e5, props: { mag: p.mag, depthKm: depth, km, felt: p.felt ?? undefined, local },
      });
    }
    ctx.setEvents([...ev.values()]);
  },
});

const tsunami = defineAdapter({
  id: 'tsunami',
  intervalMs: 5 * 60e3,
  async poll(ctx) {
    const x = await ctx.text('https://www.tsunami.gov/events/xml/PAAQAtom.xml'), ev: CityEvent[] = [];
    if (!/<feed/.test(x)) throw new Error('tsunami feed is not Atom');
    for (const e of xmlAll(x, 'entry')) {
      const text = plain(e.inner, 4000), cat = /Category:\s*(Warning|Watch|Advisory|Information|Threat)/i.exec(text)?.[1] ?? /\b(Warning|Watch|Advisory)\b/.exec(xmlText(x, 'title'))?.[1], t = ts(xmlText(e.inner, 'updated'));
      // only what concerns this coast; Pacific bulletins are not Boston's business
      if (!cat || !t || /Information/i.test(cat) || !/East Coast|Atlantic|Massachusetts|New England|Maine/i.test(text) || Date.now() - t > 864e5) continue;
      ev.push({ id: 'tsunami:' + t, kind: 'weather-alert', source: 'tsunami', title: `Tsunami ${cat.toLowerCase()}, US East Coast`, detail: plain(text, 400), t, severity: /Warning/i.test(cat) ? 3 : 2, basis: 'observed', url: 'https://www.tsunami.gov/', expires: t + 864e5, props: {} });
    }
    ctx.setEvents(ev);
    ctx.env('tsunami', { active: ev.length, latest: xmlText(x, 'title') }, ts(xmlText(x, 'updated')) ?? Date.now());
  },
});

/** Weather balloons heard by SondeHub volunteers. Receiver callsigns and positions are not kept. */
const sondes = defineAdapter({
  id: 'radiosondes',
  intervalMs: 2 * 60e3,
  async poll(ctx) {
    const d = await ctx.json<Record<string, any>>(`https://api.v2.sondehub.org/sondes?lat=${CENTER.lat}&lon=${CENTER.lon}&distance=450000&last=10800`), out: Entity[] = [];
    for (const [serial, s] of Object.entries(d)) {
      const t = ts(s.datetime); if (!t || Date.now() - t > 3 * 36e5 || s.lat == null) continue;
      const age = Date.now() - t, down = s.vel_v < -1;
      out.push({ id: 'radiosondes:' + serial, kind: 'other', source: 'radiosondes', basis: 'observed', label: `Weather balloon ${s.type ?? ''}`.trim(), lat: s.lat, lon: s.lon, alt: s.alt, heading: s.heading, speed: s.vel_h, t, expires: t + 3 * 36e5, props: { layer: 'sky', class: 'balloon', status: age > 15 * 60e3 ? 'last heard' : down ? 'falling' : 'rising', readings: readings([['Altitude', s.alt / 1000, 'km'], ['Temperature', s.temp, '°C'], ['Humidity', s.humidity, '%'], ['Vertical speed', s.vel_v, 'm/s'], ['Wind', s.vel_h, 'm/s']]), km: Math.round(distM(s.lat, s.lon, CENTER.lat, CENTER.lon) / 1000), toward: Math.round(bearing(CENTER.lat, CENTER.lon, s.lat, s.lon)), url: `https://sondehub.org/${serial}` } });
    }
    ctx.setEntities(out);
  },
});

const seismographs = defineAdapter({
  id: 'seismographs',
  intervalMs: 24 * 3600e3,
  async poll(ctx) {
    const txt = await ctx.text(`https://service.iris.edu/fdsnws/station/1/query?minlatitude=42.15&maxlatitude=42.58&minlongitude=-71.34&maxlongitude=-70.74&level=station&format=text&endafter=${new Date().toISOString().slice(0, 10)}`);
    const out = new Map<string, Entity>();
    for (const l of txt.split('\n').slice(1)) {
      const [net, sta, la, lo, el, name] = l.split('|'); if (!sta || net === 'SY') continue;
      const key = `${(+la).toFixed(3)},${(+lo).toFixed(3)}`; if (out.has(key)) continue;
      // a station list, not live data: the timestamp is when we confirmed it is still operating
      out.set(key, { id: `seismographs:${net}-${sta}`, kind: 'sensor', source: 'seismographs', basis: 'observed', label: `Seismograph, ${name}`, lat: +la, lon: +lo, alt: +el, t: Date.now(), props: { network: ({ NE: 'New England Seismic Network', NP: 'USGS strong motion', PN: 'school seismograph' } as Record<string, string>)[net] ?? net, station: sta } });
    }
    if (!out.size) throw new Error('no stations returned');
    ctx.setEntities([...out.values()]);
  },
});

export default [quakes, tsunami, sondes, seismographs];
