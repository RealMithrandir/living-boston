import { defineAdapter, ts, localDate, localOffsetMs } from '../../../../server/src/core/adapter.ts';
import { CENTER, type CityEvent, type Entity } from '../../../../shared/model.ts';
import { fromOmm, look, sgp4, subpoint, sunlit, sunVec, type Elements, type Vec } from './_orbit.ts';
import { altaz, crossing, elongation, moon, moonEcl, planet, PLANETS, separation, sun, sunEcl, topo, T } from './_astro.ts';

const { lat: LAT, lon: LON } = CENTER, R1 = (v: number) => Math.round(v * 10) / 10;
const COMPASS = ['north', 'north-northeast', 'northeast', 'east-northeast', 'east', 'east-southeast', 'southeast', 'south-southeast', 'south', 'south-southwest', 'southwest', 'west-southwest', 'west', 'west-northwest', 'northwest', 'north-northwest'];
const dir = (az: number) => COMPASS[Math.round((az % 360) / 22.5) % 16];
const clock = (t: number) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }).format(t);
const day = (t: number) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric' }).format(t);
const sunEl = (t: number) => look(sunVec(t), t, LAT, LON).el;

const FAMOUS: Record<number, string> = { 25544: 'International Space Station', 48274: 'Tiangong space station', 20580: 'Hubble Space Telescope' };
/** CelesTrak: fetched at most every 6 h (their limit is one download per 2 h per group); positions are propagated locally. */
let sats: { el: Elements; at: (t: number) => Vec }[] = [], satsAt = 0, passes: CityEvent[] = [], passesAt = 0;

const celestrak = defineAdapter({
  id: 'celestrak',
  intervalMs: 30e3,
  staleAfterMs: 5 * 60e3,
  async poll(ctx) {
    const now = Date.now();
    if (!sats.length || now - satsAt > 6 * 3600e3) {
      let raw = ctx.cacheGet<any[]>('gp');
      if (!raw) {
        raw = [];
        for (const g of ['stations', 'visual']) raw.push(...await ctx.json(`https://celestrak.org/NORAD/elements/gp.php?GROUP=${g}&FORMAT=json`, { timeoutMs: 40000 }));
        ctx.cacheSet('gp', raw, 6 * 3600e3);
      }
      const seen = new Set<number>(), list: typeof sats = [];
      for (const o of raw) {
        const el = fromOmm(o); if (seen.has(el.id) || now - el.epoch > 5 * 864e5 || 2 * Math.PI / el.n >= 225) continue; // stale elements are not worth drawing
        // of the station complex keep one object each, not every docked module
        if (/POISK|NAUKA|WENTIAN|MENGTIAN|PROGRESS|SOYUZ-MS|DRAGON|SHENZHOU|TIANZHOU|CYGNUS|HTV/.test(el.name)) continue;
        seen.add(el.id); list.push({ el, at: sgp4(el) });
      }
      if (!list.length) throw new Error('no fresh orbital elements');
      sats = list; satsAt = now; passesAt = 0;
    }
    const dark = sunEl(now) < -6, out: Entity[] = []; let litUp = 0;
    for (const { el, at } of sats) {
      const p = at(now), l = look(p, now, LAT, LON); if (!(l.el > 5)) continue;
      const s = subpoint(p, now), lit = sunlit(p, now), later = look(at(now + 5000), now + 5000, LAT, LON); if (lit && l.el > 10) litUp++;
      out.push({
        id: 'celestrak:' + el.id, kind: 'satellite', source: 'celestrak', basis: 'estimated', label: FAMOUS[el.id] ?? nice(el.name), lat: s.lat, lon: s.lon, alt: Math.round(s.alt * 1000), t: now, expires: now + 120e3,
        props: { az: R1(l.az), el: R1(l.el), rangeKm: Math.round(l.range), azRate: Math.round((((later.az - l.az + 540) % 360) - 180) * 200) / 1000, elRate: Math.round((later.el - l.el) * 200) / 1000, sunlit: lit, visible: lit && dark && l.el > 10, norad: el.id, elementsAgeH: Math.round((now - el.epoch) / 36e5), featured: !!FAMOUS[el.id] || undefined },
      });
    }
    ctx.setEntities(out);
    ctx.env('satellites', { aboveHorizon: out.length, sunlit: litUp, visibleNow: dark ? litUp : 0, tracked: sats.length }, now, 'estimated');
    if (now - passesAt > 30 * 60e3) { passes = findPasses(now); passesAt = now; }
    ctx.setEvents(passes.filter((e) => e.end! > now - 60e3));
  },
});
const nice = (s: string) => s.replace(/ R\/B.*$/, ' rocket body').replace(/ DEB$/, ' debris');

function findPasses(now: number): CityEvent[] {
  const ev: CityEvent[] = [], H = 10;
  for (const id of Object.keys(FAMOUS).map(Number)) {
    const s = sats.find((x) => x.el.id === id); if (!s) continue;
    const f = (t: number) => look(s.at(t), t, LAT, LON);
    for (let t = now - 10 * 60e3; t < now + 48 * 3600e3;) {
      if (f(t).el < H) { t += 30e3; continue; }
      const edge = (a: number, b: number) => { const up = f(b).el > H; for (let i = 0; i < 14; i++) { const m = (a + b) / 2; if (f(m).el > H === up) b = m; else a = m; } return Math.round(b / 1000) * 1000; };
      const rise = edge(t - 30e3, t); let end = t; while (f(end).el >= H) end += 15e3; const set = edge(end - 15e3, end);
      let max = { el: 0, az: 0, t: rise, range: 0 }, seenFrom = 0, seenTo = 0, best = { el: 0, az: 0, t: 0 };
      for (let x = rise; x <= set; x += 2000) {
        const q = f(x); if (q.el > max.el) max = { ...q, t: x };
        if (sunEl(x) < -6 && sunlit(s.at(x), x)) { seenFrom ||= x; seenTo = x; if (q.el > best.el) best = { el: q.el, az: q.az, t: x }; }
      }
      t = end + 60e3;
      const visible = seenTo - seenFrom >= 30e3; if (set < now || (!visible && (id !== 25544 || max.el < 45))) continue; // an unseen pass is only worth a mention when it is nearly overhead
      const a = f(rise), z = f(set), track = []; for (let i = 0; i <= 8; i++) { const x = rise + ((set - rise) * i) / 8, q = f(x); track.push([x, R1(q.az), R1(q.el)]); }
      ev.push({
        id: `celestrak:pass-${id}-${Math.round(max.t / 600e3)}`, kind: 'satellite-pass', source: 'celestrak', basis: 'estimated', severity: visible && best.el >= 40 ? 1 : 0, t: s.el.epoch, start: rise, end: set, expires: set + 10 * 60e3,
        title: visible ? `${FAMOUS[id]} visible ${clock(seenFrom)}, up to ${Math.round(best.el)}° high` : `${FAMOUS[id]} passes overhead unseen, ${clock(max.t)}`,
        detail: visible ? `Rises in the ${dir(a.az)} at ${clock(rise)}, highest (${Math.round(max.el)}°) in the ${dir(max.az)} at ${clock(max.t)}, sets in the ${dir(z.az)} at ${clock(set)}.${seenFrom > rise + 10e3 ? ' Emerges from Earth’s shadow on the way.' : ''}${seenTo < set - 10e3 ? ' Fades into Earth’s shadow before setting.' : ''}` : `Peak ${Math.round(max.el)}° in the ${dir(max.az)}. ${sunEl(max.t) > -6 ? 'The sky is too bright to see it.' : 'It is in Earth’s shadow.'}`,
        place: 'Boston sky', url: id === 25544 ? 'https://spotthestation.nasa.gov/' : undefined,
        props: { norad: id, visible, rise: { t: rise, az: R1(a.az), el: H }, max: { t: max.t, az: R1(max.az), el: R1(max.el), rangeKm: Math.round(max.range) }, set: { t: set, az: R1(z.az), el: H }, ...(visible ? { seen: { from: seenFrom, to: seenTo, bestEl: R1(best.el) } } : {}), track },
      });
    }
  }
  return ev.sort((a, b) => a.start! - b.start!);
}

// IMO working list of annual showers: solar longitude of maximum (J2000), zenithal hourly rate
const SHOWERS: [string, number, number][] = [['Quadrantids', 283.15, 80], ['Lyrids', 32.32, 18], ['Eta Aquariids', 45.5, 50], ['Southern delta Aquariids', 127.6, 25], ['Perseids', 140.0, 100], ['Orionids', 208, 20], ['Leonids', 235.27, 15], ['Geminids', 262.2, 150], ['Ursids', 270.7, 10]];
const PHASE = ['New moon', 'First quarter moon', 'Full moon', 'Last quarter moon'];
const phaseName = (e: number) => (e < 7 || e > 353 ? 'New moon' : e < 83 ? 'Waxing crescent' : e < 97 ? 'First quarter' : e < 173 ? 'Waxing gibbous' : e < 187 ? 'Full moon' : e < 263 ? 'Waning gibbous' : e < 277 ? 'Last quarter' : 'Waning crescent');

/** Next rise and set within 26 h; h0 is the standard altitude. */
function riseSet(f: (t: number) => number, now: number, h0: number) {
  let rise: number | undefined, set: number | undefined, prev = f(now) - h0;
  for (let t = now + 5 * 60e3; t < now + 26 * 3600e3 && !(rise && set); t += 5 * 60e3) {
    const cur = f(t) - h0;
    if ((prev < 0) !== (cur < 0)) { const x = Math.round((t - 5 * 60e3 + (5 * 60e3 * prev) / (prev - cur)) / 60e3) * 60e3; if (cur > 0) rise ??= x; else set ??= x; }
    prev = cur;
  }
  return { rise, set };
}
let almanac: CityEvent[] = [], almanacAt = 0;

const astronomy = defineAdapter({
  id: 'astronomy',
  intervalMs: 2 * 60e3,
  async poll(ctx) {
    const now = Date.now(), m = moon(now), el = elongation(now), am = altaz(m, now, LAT, LON), as = altaz(sun(now), now, LAT, LON), illum = (1 - Math.cos((separation(sun(now), m) * Math.PI) / 180)) / 2;
    const up = (f: (t: number) => any, t: number) => altaz(f(t), t, LAT, LON).el;
    const planets = PLANETS.map((n) => { const p = planet(n, now), a = altaz(p, now, LAT, LON); return { name: n, az: R1(a.az), el: R1(a.el), mag: R1(p.mag), elongation: Math.round(p.elong), up: a.el > 0, visible: a.el > 8 && as.el < -6 && p.elong > 12, ...riseSet((t) => up((x) => planet(n, x), t), now, -0.57) }; });
    ctx.env('sky', { moon: { phase: phaseName(el), elongation: R1(el), illumination: Math.round(illum * 100) / 100, az: R1(am.az), el: R1(am.el), distKm: Math.round(m.distKm), ...riseSet((t) => up(moon, t), now, 0.125) }, sun: { az: R1(as.az), el: R1(as.el) }, planets, accuracy: 'Moon 0.02°, planets a few arcminutes' }, now, 'estimated');
    if (now - almanacAt > 3600e3) { almanac = build(now); almanacAt = now; }
    ctx.setEvents(almanac);
  },
});

function build(now: number): CityEvent[] {
  const ev: CityEvent[] = [], midnight = now - (now % 864e5);
  const push = (key: string, t: number, title: string, detail: string, severity: 0 | 1 | 2, end = t + 3600e3, props: Record<string, unknown> = {}) => ev.push({ id: `astronomy:${key}`, kind: 'astronomy', source: 'astronomy', title, detail, place: 'Boston sky', t: midnight, start: t, end, severity, basis: 'scheduled', expires: end + 6 * 3600e3, props });
  for (let t = midnight - 864e5; t < midnight + 400 * 864e5; t += 864e5) for (let q = 0; q < 4; q++) {
    const g = (x: number) => ((elongation(x) - q * 90 + 540) % 360) - 180; const a = g(t); if (!(a <= 0 && a > -30 && g(t + 864e5) > 0)) continue;
    const x = Math.round(crossing(elongation, q * 90, t, t + 864e5) / 60e3) * 60e3, dist = moonEcl(x).distKm;
    if (x > now - 12 * 3600e3 && x < now + 12 * 864e5) push(`moon-${q}-${localDate(x)}`, x, `${PHASE[q]}, ${day(x)} at ${clock(x)}`, `${Math.round(dist / 100) * 100} km away.${q === 2 && dist < 360000 ? ' A perigee full moon: larger than usual, with higher tides.' : ''}`, q === 2 && x - now < 2 * 864e5 ? 1 : 0, x + 3600e3, { illumination: [0, 0.5, 1, 0.5][q] });
    if (q === 0) { const e = solarEclipse(x); if (e && e.end > now) push(`solar-eclipse-${localDate(x)}`, e.start, `Partial solar eclipse seen from Boston, ${day(e.max)}`, `${Math.round(e.mag * 100)}% of the Sun’s diameter is covered at ${clock(e.max)}. Begins ${clock(e.start)}, ends ${clock(e.end)} (or at sunset). Never look without eclipse glasses.`, e.max - now < 7 * 864e5 ? 2 : 0, e.end, { magnitude: Math.round(e.mag * 100) / 100 }); }
    if (q === 2) { const e = lunarEclipse(x); if (e && e.end > now) push(`lunar-eclipse-${localDate(x)}`, e.start, `${e.mag >= 1 ? 'Total' : 'Partial'} lunar eclipse seen from Boston, ${day(e.max)}`, `Greatest at ${clock(e.max)}, umbral magnitude ${e.mag.toFixed(2)}. Partial phase ${clock(e.start)} to ${clock(e.end)}.`, e.max - now < 7 * 864e5 ? 2 : 0, e.end, { magnitude: Math.round(e.mag * 100) / 100 }); }
  }
  for (const [name, lon, zhr] of SHOWERS) for (let t = now - 2 * 864e5; t < now + 21 * 864e5; t += 864e5) {
    const L = (x: number) => (((sunEcl(x).geo - 1.396971 * T(x)) % 360) + 360) % 360, g = (x: number) => ((L(x) - lon + 540) % 360) - 180;
    if (!(g(t) <= 0 && g(t) > -5 && g(t + 864e5) > 0)) continue;
    const x = Math.round(crossing(L, lon, t, t + 864e5) / 1800e3) * 1800e3, night = x + localOffsetMs(x), evening = x - (((night % 864e5) + 864e5) % 864e5) + (((night % 864e5) / 36e5) < 12 ? -5 : 19) * 36e5;
    if (evening + 11 * 3600e3 < now) continue;
    const ill = (1 - Math.cos((elongation(evening + 5 * 36e5) * Math.PI) / 180)) / 2;
    push('meteors-' + name.replace(/\W/g, '') + '-' + localDate(x).slice(0, 4), evening, `${name} meteor shower peaks the night of ${day(evening)}`, `Up to ${zhr} meteors an hour under a perfect sky; far fewer from the city. Moon ${Math.round(ill * 100)}% lit that night.`, evening - now < 864e5 && zhr >= 50 ? 1 : 0, evening + 10 * 3600e3, { zhr, moonlight: Math.round(ill * 100) / 100 });
  }
  return ev;
}
function solarEclipse(x: number) {
  let best = { mag: 0, t: 0 }, start = 0, end = 0;
  for (let t = x - 4 * 36e5; t < x + 4 * 36e5; t += 60e3) {
    const s = sun(t); if (altaz(s, t, LAT, LON).el < 0) continue;
    const m = topo(moon(t), t, LAT, LON), rs = Math.asin(695700 / s.distKm), rm = Math.asin(1737.4 / m.distKm), mag = (rs + rm - (separation(s, m) * Math.PI) / 180) / (2 * rs); if (mag <= 0) continue;
    start ||= t; end = t; if (mag > best.mag) best = { mag, t };
  }
  return best.mag > 0.01 ? { mag: best.mag, max: best.t, start, end } : null;
}
function lunarEclipse(x: number) {
  let best = { mag: 0, t: 0 }, start = 0, end = 0, seen = false;
  for (let t = x - 3 * 36e5; t < x + 3 * 36e5; t += 60e3) {
    const s = sun(t), m = moon(t), k = 180 / Math.PI, par = Math.asin(6378.14 / m.distKm) * k, sp = Math.asin(6378.14 / s.distKm) * k, sr = Math.asin(695700 / s.distKm) * k, mr = Math.asin(1737.4 / m.distKm) * k;
    const umbra = 1.01 * par + sp - sr, d = separation({ ra: (s.ra + 180) % 360, dec: -s.dec, distKm: 1 }, m), mag = (umbra + mr - d) / (2 * mr); if (mag <= 0) continue;
    start ||= t; end = t; if (mag > best.mag) best = { mag, t }; if (altaz(m, t, LAT, LON).el > 0) seen = true;
  }
  return best.mag > 0.01 && seen ? { mag: best.mag, max: best.t, start, end } : null;
}

const spaceWeather = defineAdapter({
  id: 'space-weather',
  intervalMs: 10 * 60e3,
  async poll(ctx) {
    const S = 'https://services.swpc.noaa.gov';
    const [k, o, f, w, b, sc] = await Promise.allSettled([ctx.json(`${S}/products/noaa-planetary-k-index-forecast.json`), ctx.json(`${S}/json/ovation_aurora_latest.json`), ctx.json(`${S}/json/goes/primary/xray-flares-latest.json`), ctx.json(`${S}/products/summary/solar-wind-speed.json`), ctx.json(`${S}/products/summary/solar-wind-mag-field.json`), ctx.json(`${S}/products/noaa-scales.json`)]);
    if (k.status === 'rejected') throw k.reason;
    const g = <X,>(r: PromiseSettledResult<X>) => (r.status === 'fulfilled' ? r.value : undefined), now = Date.now();
    const rows = (k.value as any[]).map((r) => (Array.isArray(r) ? { time_tag: r[0], kp: +r[1], observed: r[2] } : r)).filter((r) => Number.isFinite(+r.kp)).map((r) => ({ t: Date.parse(String(r.time_tag).replace(' ', 'T') + 'Z'), kp: +r.kp, kind: r.observed }));
    const obs = rows.filter((r) => r.kind !== 'predicted' && r.t <= now).at(-1), next = rows.filter((r) => r.t > now - 3 * 36e5 && r.t < now + 36 * 36e5 && r.kind === 'predicted'), peak = next.reduce((m, r) => (r.kp > m.kp ? r : m), next[0] ?? obs!);
    let overhead: number | undefined, north: number | undefined; const ov = g(o) as any;
    if (ov?.coordinates) { overhead = 0; north = 0; for (const [lon, lat, p] of ov.coordinates) { if (lon < 287 || lon > 291) continue; if (lat === 42) overhead = Math.max(overhead, p); else if (lat > 42 && lat <= 48) north = Math.max(north, p); } }
    const flare = (g(f) as any)?.[0], wind = (g(w) as any)?.[0] ?? g(w), mag = (g(b) as any)?.[0] ?? g(b), scales = (g(sc) as any)?.['0'];
    ctx.env('aurora', JSON.parse(JSON.stringify({ kp: obs?.kp, kpPeakNext36h: peak?.kp, kpPeakAt: peak?.t, probabilityOverhead: overhead, probabilityNorthHorizon: north, solarWindKmS: wind?.proton_speed ?? (wind?.WindSpeed ? +wind.WindSpeed : undefined), bzNt: mag?.bz_gsm ?? (mag?.Bz ? +mag.Bz : undefined), xrayClass: flare?.current_class, lastFlare: flare ? { class: flare.max_class, t: ts(flare.max_time) } : undefined, scales: scales ? { R: +scales.R.Scale, S: +scales.S.Scale, G: +scales.G.Scale } : undefined })), obs?.t ?? now);
    const ev: CityEvent[] = [];
    if (peak && peak.kp >= 6) ev.push({ id: 'space-weather:aurora-' + localDate(peak.t), kind: 'astronomy', source: 'space-weather', title: `Aurora possible: Kp ${Math.round(peak.kp)} forecast ${day(peak.t)} near ${clock(peak.t)}`, detail: 'NOAA forecasts a geomagnetic storm strong enough that aurora may reach the northern horizon from New England. Needs clear, dark sky.', t: now, start: peak.t, end: peak.t + 3 * 36e5, severity: peak.kp >= 7.5 ? 2 : 1, basis: 'estimated', url: 'https://www.swpc.noaa.gov/products/aurora-30-minute-forecast', expires: peak.t + 6 * 36e5, props: { kp: peak.kp } });
    if ((north ?? 0) >= 30 && sunEl(now) < -8) ev.push({ id: 'space-weather:oval-' + localDate(now), kind: 'astronomy', source: 'space-weather', title: 'The auroral oval is within sight of New England', detail: `NOAA’s model puts the chance of aurora at ${north}% just north of Boston.`, t: ts(ov['Observation Time']) ?? now, severity: 2, basis: 'estimated', expires: now + 3600e3, props: { north, overhead } });
    const ft = ts(flare?.max_time), big = /^(X|M[5-9])/.test(flare?.max_class ?? '');
    if (big && ft && now - ft < 24 * 36e5) ev.push({ id: 'space-weather:flare-' + ft, kind: 'astronomy', source: 'space-weather', title: `Solar flare, class ${flare.max_class}`, detail: 'Peak X-ray flux measured by NOAA GOES.', t: ft, start: ts(flare.begin_time), end: ts(flare.end_time), severity: flare.max_class[0] === 'X' ? 1 : 0, basis: 'observed', expires: ft + 24 * 36e5, props: { class: flare.max_class } });
    ctx.setEvents(ev);
  },
});

/** Only launches a Bostonian could plausibly see: Wallops, and the Cape when it climbs the coast. */
const launches = defineAdapter({
  id: 'launch-library',
  intervalMs: 2 * 3600e3, // free tier: 15 requests an hour
  async poll(ctx) {
    const d = await ctx.json('https://ll.thespacedevs.com/2.3.0/launches/upcoming/?limit=30&mode=normal', { timeoutMs: 40000 }), now = Date.now(), ev: CityEvent[] = [];
    for (const l of d.results ?? []) {
      const loc = String(l.pad?.location?.name ?? ''), net = ts(l.net), precise = /Second|Minute|Hour/.test(l.net_precision?.name ?? ''); if (!net || net < now - 2 * 36e5 || net > now + 14 * 864e5 || !precise) continue;
      const wallops = /Wallops/.test(loc), cape = /Cape Canaveral|Kennedy/.test(loc); if (!wallops && !cape) continue;
      const night = sunEl(net + 5 * 60e3), name = String(l.name).replace(/\s*\|\s*/, ': ');
      ev.push({
        id: 'launch-library:' + l.id, kind: 'launch', source: 'launch-library', title: `${name} from ${wallops ? 'Wallops Island' : 'Cape Canaveral'}, ${day(net)} ${clock(net)}`,
        detail: wallops ? 'Wallops launches climb out over the Atlantic and can be seen low in the south from Boston in a dark, clear sky.' : `Seen from Boston only when the rocket flies up the coast${night < -4 && night > -20 ? '; the twilight timing would favour it' : ''}. Orbit: ${l.mission?.orbit?.name ?? 'not published'}.`,
        t: ts(l.last_updated) ?? now, start: ts(l.window_start) ?? net, end: Math.max(ts(l.window_end) ?? 0, net + 15 * 60e3), severity: wallops && night < 0 && net - now < 2 * 864e5 ? 1 : 0, basis: 'scheduled', url: 'https://thespacedevs.com/', expires: net + 3 * 36e5,
        props: { status: l.status?.abbrev, net, sunElevationBoston: Math.round(night), orbit: l.mission?.orbit?.abbrev },
      });
    }
    ctx.setEvents(ev);
  },
});

const neo = defineAdapter({
  id: 'jpl-close-approaches',
  intervalMs: 6 * 3600e3,
  async poll(ctx) {
    const d = await ctx.json('https://ssd-api.jpl.nasa.gov/cad.api?date-min=now&date-max=%2B14&dist-max=0.05&sort=date'), ix = (n: string) => d.fields.indexOf(n), LD = 0.00256955529, now = Date.now(), ev: CityEvent[] = [];
    for (const r of d.data ?? []) {
      const m = /^(\d{4})-(\w{3})-(\d\d) (\d\d):(\d\d)/.exec(r[ix('cd')]); if (!m) continue;
      const t = Date.UTC(+m[1], ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].indexOf(m[2]), +m[3], +m[4], +m[5]) - 69e3, au = +r[ix('dist')], h = +r[ix('h')], lo = Math.round((1329e3 / Math.sqrt(0.25)) * 10 ** (-h / 5)), hi = Math.round((1329e3 / Math.sqrt(0.05)) * 10 ** (-h / 5));
      if ((au > LD * 1.5 && h > 22) || t < now - 3600e3) continue;
      ev.push({ id: 'jpl-close-approaches:' + r[ix('des')].replace(/\s/g, '-') + '-' + localDate(t), kind: 'astronomy', source: 'jpl-close-approaches', title: `Asteroid ${r[ix('des')]} passes ${R1(au / LD)} lunar distances away, ${day(t)}`, detail: `Roughly ${lo} to ${hi} m across (from its brightness), moving ${R1(+r[ix('v_rel')])} km/s. No danger.`, t: now - (now % 864e5), start: t, end: t + 3600e3, severity: au < LD * 0.5 ? 1 : 0, basis: 'estimated', url: 'https://cneos.jpl.nasa.gov/ca/', expires: t + 12 * 36e5, props: { lunarDistances: R1(au / LD), uncertainty: r[ix('t_sigma_f')] } });
    }
    ctx.setEvents(ev);
  },
});

export default [celestrak, astronomy, spaceWeather, launches, neo];
