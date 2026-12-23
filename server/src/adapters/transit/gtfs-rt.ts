import { defineAdapter, plain, type AdapterContext } from '../../core/adapter.ts';
import { inBounds, type CityEvent, type Entity, type EntityKind } from '../../../../shared/model.ts';
import { CITY } from '../../../../shared/city.ts';
import { gtfsRoutes, gtfsStops, serviceAlerts, tripUpdates, vehiclePositions, type GtfsRoute, type GtfsStop } from './_gtfs.ts';

/**
 * Buses, trains and trams from any agency that publishes GTFS-realtime vehicle positions. A city lists its agencies in
 * city.json ("transit") and each becomes a feed, transit-<id>. Route names, colours and kinds come from the agency's
 * static GTFS, fetched once a day; without it vehicles are drawn as buses and labelled with the route id.
 *
 * `props.route` matches the keys tools/bake/shapes.py writes (route_id for rail, the short name for buses), so vehicles
 * follow their baked lines. An agency with a richer API of its own deserves its own feed in the city's folder.
 *
 * Optional: `tripUpdates` puts each vehicle's lateness in its panel, and `alerts` publishes the agency's service alerts as
 * events, placed at the first stop they name (from the static GTFS's stops.txt).
 */
const OCC = ['EMPTY', 'MANY_SEATS_AVAILABLE', 'FEW_SEATS_AVAILABLE', 'STANDING_ROOM_ONLY', 'CRUSHED_STANDING_ROOM_ONLY', 'FULL', 'NOT_ACCEPTING_PASSENGERS'];
/** GTFS route_type, basic and extended, to the kind of vehicle drawn. */
export function kindOf(t: number | undefined): EntityKind {
  if (t == null) return 'bus';
  if (t === 0 || t === 5 || t === 12 || (t >= 900 && t < 1000)) return 'lightrail';
  if (t === 1 || (t >= 400 && t < 500)) return 'subway';
  if (t === 2 || (t >= 100 && t < 200)) return 'commuter';
  if (t === 4 || (t >= 1000 && t < 1100)) return 'ferry';
  return 'bus';
}

const EFFECT = ['', 'No service', 'Reduced service', 'Significant delays', 'Detour', 'Additional service', 'Modified service', 'Other effect', '', 'Stop moved', 'No effect', 'Accessibility issue'];
const CAUSE = ['', '', '', 'Technical problem', 'Strike', 'Demonstration', 'Accident', 'Holiday', 'Weather', 'Maintenance', 'Construction', 'Police activity', 'Medical emergency'];
/** A bus network's notices are mostly detours: only lost or thinned service stands out. */
const severity = (effect?: number): CityEvent['severity'] => (effect === 1 ? 2 : effect === 2 || effect === 3 ? 1 : 0);
const clip = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…');
const lateness = (d: number) => (Math.abs(d) < 60 ? 'On time' : `${Math.round(Math.abs(d) / 60)} min ${d > 0 ? 'late' : 'early'}`);

function alertEvents(buf: Buffer, id: string, agency: string, net: Static | undefined, now: number): CityEvent[] {
  const out: CityEvent[] = [], seen = new Set<string>();
  for (const a of serviceAlerts(buf)) {
    const header = a.header && plain(a.header), description = a.description && plain(a.description);
    const title = header || description, key = `${header}\n${description}`;
    if (!title || seen.has(key)) continue; seen.add(key);
    // Some agencies stamp each period's end when the alert was written, and leave it in the feed while it lasts: an alert
    // still published is current unless its last period closed more than a day ago, and then its end is not shown.
    const period = a.periods.find((p) => (p.start ?? 0) <= now && (p.end ?? Infinity) >= now), last = a.periods.at(-1);
    if (!period && last?.end != null && last.end < now - 24 * 3600e3) continue;
    const start = (period ?? last)?.start, end = period?.end;
    const st = a.stops.map((s) => net?.stops[s]).find(Boolean);
    if (st && !inBounds(st.lat, st.lon, 0.05)) continue;
    const routes = [...new Set(a.routes.map((r) => net?.routes[r]?.short ?? r))];
    out.push({
      id: `${id}:alert:${a.id || out.length}`, kind: 'transit-alert', source: id, title: clip(title, 140),
      detail: description && description !== title ? clip(description, 240) : undefined,
      ...(st ? { lat: st.lat, lon: st.lon, place: st.name } : {}),
      t: start ?? now, start, end, severity: severity(a.effect), basis: 'observed', url: a.url, expires: now + 10 * 60e3,
      props: { effect: a.effect ? EFFECT[a.effect] || undefined : undefined, cause: a.cause ? CAUSE[a.cause] || undefined : undefined, routes: routes.slice(0, 12), agency },
    });
  }
  return out;
}

type Static = { at: number; routes: Record<string, GtfsRoute>; stops: Record<string, GtfsStop> };

export default (CITY.transit ?? []).map((f) => {
  const id = 'transit-' + f.id; let net: Static | undefined, alertsAt = 0;
  /** the other feeds are extras: when one fails, vehicles still move and the failure is logged */
  const extra = async <T,>(ctx: AdapterContext, what: string, url: string, read: (b: Buffer) => T) => {
    try { return read(await ctx.buffer(url, { timeoutMs: 15e3 })); } catch (e) { ctx.log(`${what}: ${(e as Error).message}`); return undefined; }
  };
  return defineAdapter({
    id,
    intervalMs: 15e3,
    staleAfterMs: 120e3,
    async poll(ctx) {
      const d = vehiclePositions(await ctx.buffer(f.vehicles, { timeoutMs: 12e3 })), now = Date.now();
      if (f.gtfs && (!net || now - net.at > 24 * 3600e3)) {
        // a failed download keeps yesterday's names and is tried again in an hour
        // a big network's zip passes the fetcher's 30 MB default (Transmilenio's is 116 MB)
        const z = await ctx.buffer(f.gtfs, { timeoutMs: 120e3, maxBytes: 400e6 }).catch((e) => { ctx.log(`static GTFS: ${(e as Error).message}`); return undefined; });
        const r = z && (() => { try { return { routes: gtfsRoutes(z), stops: f.alerts ? gtfsStops(z) : {} }; } catch { return undefined; } })();
        net = r ? { at: now, ...r } : { at: now - 23 * 3600e3, routes: net?.routes ?? {}, stops: net?.stops ?? {} };
      }
      const late = new Map<string, number>();
      if (f.tripUpdates) for (const u of (await extra(ctx, 'trip updates', f.tripUpdates, tripUpdates)) ?? []) {
        if (u.delay == null || Math.abs(u.delay) > 3 * 3600) continue;
        if (u.vehicle) late.set('v:' + u.vehicle, u.delay);
        if (u.trip) late.set('t:' + u.trip, u.delay);
      }
      if (f.alerts && now - alertsAt > 60e3) {
        alertsAt = now;
        const ev = await extra(ctx, 'alerts', f.alerts, (b) => alertEvents(b, id, f.name, net, now));
        if (ev) ctx.setEvents(ev);
      }
      const routes = net && { r: net.routes };
      const out: Entity[] = [];
      for (const v of d.vehicles) {
        if (!v.id || !inBounds(v.lat, v.lon, 0.05)) continue;
        const t = v.t ?? d.t ?? now; if (now - t > 10 * 60e3) continue;
        const r = v.route ? routes?.r[v.route] : undefined, kind = kindOf(r?.type), rail = kind !== 'bus';
        const short = r?.short ?? v.route ?? '', name = r?.name || short, delay = late.get('v:' + v.id) ?? (v.trip ? late.get('t:' + v.trip) : undefined);
        out.push({
          id: `${id}:${v.id}`, kind, source: id, basis: 'observed', label: rail ? name || f.name : short ? `${short}` : f.name,
          lat: v.lat, lon: v.lon, heading: v.bearing, speed: v.speed, t, expires: now + 90e3,
          props: {
            route: rail ? v.route : short || v.route, routeName: name || undefined, agency: f.name, vehicle: v.label ?? v.id, color: r?.color, trip: v.trip,
            occupancy: v.occupancy == null ? undefined : OCC[v.occupancy]?.toLowerCase().replace(/_/g, ' '), schedule: delay == null ? undefined : lateness(delay),
          },
        });
      }
      ctx.setEntities(out);
    },
  });
});
