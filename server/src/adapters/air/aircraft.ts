import { defineAdapter, distM, FT, HttpError, MPS_PER_KNOT, ts, type AdapterContext } from '../../core/adapter.ts';
import { inBounds, type Entity } from '../../../../shared/model.ts';
import { AIRLINE, CARRIERS, isHeli, privateId, withhold, type Ac } from './_privacy.ts';
import { airlineName, route, warm } from './_routes.ts';
import { AIRPORT, classify, RunwayLog } from './_runways.ts';
import { CITY } from '../../../../shared/city.ts';

/** Where to ask around: the city's own choice, or 40 nautical miles about its centre. */
const AT = CITY.air ?? { lat: +CITY.center.lat.toFixed(2), lon: +CITY.center.lon.toFixed(2), nm: 40 }, HUB = AIRPORT ?? CITY.center;
const FI = `https://opendata.adsb.fi/api/v3/lat/${AT.lat}/lon/${AT.lon}/dist/${AT.nm}`, LOL = `https://api.adsb.lol/v2/point/${AT.lat}/${AT.lon}/${AT.nm}`;
/** adsb.lol allows 500 requests a day without a key (1,000 with a free one). */
const LOL_EVERY = { keyless: 175e3, keyed: 90e3 };
/** OpenSky Network, for places the community receivers barely reach. A box the size of the radius; past 25 square
 *  degrees a request costs more than one of the 400 credits a day it allows without an account, 4,000 with a free API client. */
const OS_BOX = (() => { const dn = AT.nm * 1852 / 111320, de = dn / Math.cos(AT.lat * Math.PI / 180); return { s: AT.lat - dn, n: AT.lat + dn, w: AT.lon - de, e: AT.lon + de, sq: 4 * dn * de }; })();
const OS = `https://opensky-network.org/api/states/all?extended=1&lamin=${OS_BOX.s.toFixed(3)}&lomin=${OS_BOX.w.toFixed(3)}&lamax=${OS_BOX.n.toFixed(3)}&lomax=${OS_BOX.e.toFixed(3)}`;
const OS_TOKEN = 'https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token';
const OS_CREDITS = OS_BOX.sq <= 25 ? 1 : OS_BOX.sq <= 100 ? 2 : OS_BOX.sq <= 400 ? 3 : 4;
const OS_EVERY = { keyless: 240e3 * OS_CREDITS, keyed: 25e3 * OS_CREDITS };
/** GPS height minus sea-level height here (geoid undulation, metres). Left out of city.json, heights can be a few tens of metres off. */
const GEOID = AIRPORT?.geoidM ?? 0;

const st = { fiAfter: 0, fiFails: 0, lolAfter: 0, lolAt: 0, fiError: undefined as unknown, osAfter: 0, osEvery: OS_EVERY.keyless, osToken: '', osTokenUntil: 0 };
const log = new RunwayLog();
/** hex → last time adsb.fi (which carries owners and privacy flags) showed it may be published */
const cleared = new Map<string, number>();
const typeTitle = (s: string) => s.replace(/(?<![\w-])([A-Z])([A-Z]{2,})(?![\w-])/g, (_, a, b) => a + b.toLowerCase()).replace(/\b(Airbus A)-(\d)/, '$1$2');

type Via = 'adsb.fi' | 'adsb.lol' | 'opensky';

/** OpenSky category numbers as ADS-B emitter categories (2 light = A1 ... 8 rotorcraft = A7, 9 glider = B1, 16 = C1) */
const osCategory = (n: unknown) => typeof n !== 'number' || n < 2 || n > 20 ? undefined : n <= 8 ? 'A' + (n - 1) : n <= 15 ? 'B' + (n - 8) : 'C' + (n - 15);
/** An OpenSky state vector (metres, m/s, seconds) as the readsb record the rest of this file reads (feet, knots, ft/min). */
const fromOpenSky = (v: any[], now: number): Ac => ({
  hex: v[0], flight: v[1]?.trim() || undefined, lon: v[5] ?? undefined, lat: v[6] ?? undefined,
  alt_baro: v[8] ? 'ground' : v[7] != null ? v[7] / FT : undefined, alt_geom: !v[8] && v[13] != null ? v[13] / FT : undefined,
  gs: v[9] != null ? v[9] / MPS_PER_KNOT : undefined, track: v[10] ?? undefined, baro_rate: v[11] != null ? v[11] / FT * 60 : undefined,
  squawk: v[14] ?? undefined, category: osCategory(v[17]), seen_pos: v[3] != null ? Math.max(0, now - v[3]) : undefined,
});

async function openSky(ctx: AdapterContext, t: number): Promise<{ list: Ac[]; now: number; via: Via } | undefined> {
  if (t < st.osAfter) return undefined;
  const id = ctx.secret('OPENSKY_CLIENT_ID'), secret = ctx.secret('OPENSKY_CLIENT_SECRET');
  st.osEvery = id && secret ? OS_EVERY.keyed : OS_EVERY.keyless; st.osAfter = t + st.osEvery;
  if (id && secret && t > st.osTokenUntil) {
    // tokens last 30 minutes; the client-credentials flow is the only sign-in OpenSky's API takes
    const k = await ctx.json<any>(OS_TOKEN, { method: 'POST', timeoutMs: 15e3, headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: id, client_secret: secret }).toString() });
    st.osToken = k.access_token; st.osTokenUntil = t + ((k.expires_in ?? 1800) - 120) * 1000;
  }
  try {
    const d = await ctx.json<any>(OS, { timeoutMs: 20e3, headers: id && secret ? { authorization: `Bearer ${st.osToken}` } : {} });
    const now = typeof d.time === 'number' ? d.time : t / 1000;
    return { list: (d.states ?? []).map((v: any[]) => fromOpenSky(v, now)), now: now * 1000, via: 'opensky' };
  } catch (e) {
    if (e instanceof HttpError && e.status === 401) st.osTokenUntil = 0;
    // out of credits for the day: wait as told, and no less than half an hour
    if (e instanceof HttpError && e.status === 429) st.osAfter = t + Math.max(e.retryAfterMs ?? 0, 1800e3);
    throw e;
  }
}

async function snapshot(ctx: AdapterContext): Promise<{ list: Ac[]; now: number; via: Via } | undefined> {
  const prefer = ctx.secret('AIRCRAFT_PROVIDER'), t = Date.now();
  if (prefer === 'opensky') return openSky(ctx, t);
  if (prefer !== 'adsb.lol' && t >= st.fiAfter) {
    try {
      const d = await ctx.json<any>(FI, { timeoutMs: 8000 });
      st.fiFails = 0; st.fiError = undefined;
      return { list: d.aircraft ?? d.ac ?? [], now: ts(d.now) ?? t, via: 'adsb.fi' };
    } catch (e) {
      // errors count toward adsb.fi's limit, so step back well below one request a second
      st.fiError = e; st.fiFails++;
      st.fiAfter = t + Math.max(e instanceof HttpError ? e.retryAfterMs ?? 0 : 0, Math.min(20e3 * 2 ** st.fiFails, 600e3));
    }
  }
  if (t >= st.lolAfter) {
    const key = ctx.secret('ADSB_LOL_API_KEY');
    st.lolAfter = t + (key ? LOL_EVERY.keyed : LOL_EVERY.keyless);
    const d = await ctx.json<any>(LOL, { timeoutMs: 25e3, headers: key ? { 'x-api-key': key } : {} });
    st.lolAt = Date.now();
    return { list: d.ac ?? d.aircraft ?? [], now: ts(d.now) ?? t, via: 'adsb.lol' };
  }
  // Between budgeted fallback polls there is nothing new to say; past that, admit the outage.
  if (t - st.lolAt < 200e3) return undefined;
  throw st.fiError ?? new Error('no aircraft provider available');
}

/** Aircraft around the city from community ADS-B receivers: adsb.fi, falling back to adsb.lol; or the OpenSky Network. */
export default defineAdapter({
  id: 'aircraft',
  intervalMs: 5000,
  staleAfterMs: 60e3,
  optional: ['AIRCRAFT_PROVIDER', 'ADSB_LOL_API_KEY', 'OPENSKY_CLIENT_ID', 'OPENSKY_CLIENT_SECRET'],
  async poll(ctx) {
    const snap = await snapshot(ctx); if (!snap) return;
    const { list, now, via } = snap, t0 = Date.now();
    for (const [h, t] of cleared) if (t0 - t > 24 * 3600e3) cleared.delete(h);
    // regional pressure setting, from what crews have dialled in, turns pressure altitude into height near the ground
    const qnhs = list.map((a) => a.nav_qnh).filter((q): q is number => !!q && q > 940 && q < 1060 && Math.abs(q - 1013.25) > 0.3).sort((a, b) => a - b);
    const qnh = qnhs.length >= 5 ? qnhs[qnhs.length >> 1] : 1013.25;
    const out: Entity[] = [], calls: string[] = []; let withheld = 0;
    for (const a of list) {
      if (a.lat == null || a.lon == null) continue;
      const ground = a.alt_baro === 'ground', age = a.seen_pos ?? 0;
      if (age > (ground ? 120 : 60)) continue;
      if (via !== 'adsb.fi' ? withhold(a) || !(cleared.has(a.hex) || CARRIERS.has(a.flight?.slice(0, 3) ?? '') && AIRLINE.test(a.flight?.trim() ?? '')) : withhold(a)) { withheld++; cleared.delete(a.hex); continue; }
      if (via === 'adsb.fi') cleared.set(a.hex, t0);
      const t = now - age * 1000, call = a.flight?.trim() || undefined, airline = call && AIRLINE.test(call) ? call : undefined;
      const alt = ground ? (AIRPORT && distM(a.lat, a.lon, AIRPORT.lat, AIRPORT.lon) < 4000 ? AIRPORT.groundM ?? 0 : undefined)
        : a.alt_geom != null ? Math.max(0, a.alt_geom * FT - GEOID)
        : typeof a.alt_baro === 'number' ? Math.max(0, a.alt_baro * FT + (qnh - 1013.25) * 8.23) : undefined;
      const vr = (a.geom_rate ?? a.baro_rate) != null ? (a.geom_rate ?? a.baro_rate)! * FT / 60 : undefined;
      const gs = a.gs != null ? a.gs * MPS_PER_KNOT : undefined, heading = a.track ?? a.true_heading;
      let rw: { op: 'arr' | 'dep'; rwy: string } | undefined;
      const heli = isHeli(a);
      if (AIRPORT && !ground && !heli && alt != null && gs != null && a.track != null && vr != null && distM(a.lat, a.lon, AIRPORT.lat, AIRPORT.lon) < 20e3) {
        rw = classify({ lat: a.lat, lon: a.lon, alt: alt - (AIRPORT.groundM ?? 0), track: a.track, gs, vr });
        if (rw && airline) log.add(a.hex, rw.op, rw.rwy, t);
      }
      if (airline) calls.push(airline);
      const leg = airline ? route(airline, a.lat, a.lon, rw?.op) : undefined, name = airline && airlineName(airline);
      const typeName = a.desc ? typeTitle(a.desc) : undefined;
      out.push({
        id: 'aircraft:' + (airline ? a.hex : privateId(a.hex)), kind: heli ? 'helicopter' : 'aircraft', source: 'aircraft', basis: 'observed',
        // a registration used as a callsign identifies its owner, so private aircraft are described by type only
        label: airline ? (name ? `${name} ${AIRLINE.exec(airline)![2]}` : airline) : typeName ?? a.t ?? (heli ? 'Helicopter' : 'Private aircraft'),
        lat: a.lat, lon: a.lon, alt: alt == null ? undefined : Math.round(alt), heading: heading ?? undefined, speed: gs == null ? undefined : +gs.toFixed(1), t,
        expires: t0 + (via === 'adsb.fi' ? 60e3 : via === 'opensky' ? st.osEvery + 30e3 : 200e3),
        props: {
          callsign: airline, type: a.t, typeName, category: a.category, onGround: ground || undefined, vr: vr == null ? undefined : +vr.toFixed(1),
          squawk: a.squawk, airline: name, from: leg?.from, to: leg?.to, routeBasis: leg ? 'scheduled' : undefined,
          runway: rw?.rwy, phase: rw ? (rw.op === 'arr' ? `Landing runway ${rw.rwy}` : `Departing runway ${rw.rwy}`) : undefined, via,
        },
      });
    }
    ctx.setEntities(out);
    const low = out.filter((e) => inBounds(e.lat, e.lon, 0.2) && (e.alt ?? 0) < 3000).sort((x, y) => distM(x.lat, x.lon, HUB.lat, HUB.lon) - distM(y.lat, y.lon, HUB.lat, HUB.lon));
    warm(ctx, [...low.map((e) => e.props.callsign as string | undefined).filter((c): c is string => !!c), ...calls]);
    const s = log.summary();
    if (s.last) ctx.env('runways', { airport: AIRPORT?.iata, ...s, last: undefined }, s.last, 'estimated');
  },
});
