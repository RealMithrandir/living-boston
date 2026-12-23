import { inflateRawSync } from 'node:zlib';
import { csv } from '../../core/adapter.ts';

/** Just enough protobuf for GTFS-realtime: fields by number, each a list of varints, 32/64-bit values or byte slices. */
type Field = number | Buffer;
export function pb(buf: Buffer): Map<number, Field[]> {
  const out = new Map<number, Field[]>(); let i = 0;
  // a negative int32 (a train running early) is sent as ten bytes of two's complement: its low 32 bits, read signed, are the value
  const varint = () => { let r = 0, m = 1, lo = 0, n = 0, b; do { if (i >= buf.length) throw new Error('truncated protobuf'); b = buf[i++]; if (n < 5) lo |= (b & 127) << (7 * n); r += (b & 127) * m; m *= 128; n++; } while (b & 128); return n === 10 ? lo | 0 : r; };
  while (i < buf.length) {
    const tag = varint(), no = Math.floor(tag / 8), wt = tag & 7; let v: Field;
    if (wt === 0) v = varint();
    else if (wt === 1) { v = buf.subarray(i, i + 8); i += 8; }
    else if (wt === 2) { const n = varint(); if (i + n > buf.length) throw new Error('truncated protobuf'); v = buf.subarray(i, i + n); i += n; }
    else if (wt === 5) { v = buf.readFloatLE(i); i += 4; }
    else throw new Error('bad protobuf wire type ' + wt);
    (out.get(no) ?? out.set(no, []).get(no)!).push(v);
  }
  return out;
}
const msg = (m: Map<number, Field[]> | undefined, n: number) => { const v = m?.get(n)?.[0]; return Buffer.isBuffer(v) ? pb(v) : undefined; };
const str = (m: Map<number, Field[]> | undefined, n: number) => { const v = m?.get(n)?.[0]; return Buffer.isBuffer(v) ? v.toString('utf8') : undefined; };
const num = (m: Map<number, Field[]> | undefined, n: number) => { const v = m?.get(n)?.[0]; return typeof v === 'number' ? v : undefined; };

export interface RtVehicle { id: string; label?: string; trip?: string; route?: string; lat: number; lon: number; bearing?: number; speed?: number; t?: number; status?: number; stop?: string; occupancy?: number }
/** GTFS-realtime VehiclePositions. */
export function vehiclePositions(buf: Buffer): { t?: number; vehicles: RtVehicle[] } {
  const feed = pb(buf), head = msg(feed, 1), vehicles: RtVehicle[] = [];
  for (const e of feed.get(2) ?? []) {
    if (!Buffer.isBuffer(e)) continue;
    const ent = pb(e), v = msg(ent, 4), pos = msg(v, 2), trip = msg(v, 1), desc = msg(v, 8);
    const lat = num(pos, 1), lon = num(pos, 2); if (lat == null || lon == null || (!lat && !lon)) continue;
    const t = num(v, 5);
    vehicles.push({
      id: str(desc, 1) ?? str(ent, 1) ?? '', label: str(desc, 2), trip: str(trip, 1), route: str(trip, 5), lat, lon, bearing: num(pos, 3), speed: num(pos, 5),
      t: t ? t * 1000 : undefined, status: num(v, 4), stop: str(v, 7), occupancy: num(v, 9),
    });
  }
  const t = num(head, 3);
  return { t: t ? t * 1000 : undefined, vehicles };
}

/** The text of a GTFS-realtime TranslatedString: the first translation. */
const text = (m: Map<number, Field[]> | undefined, n: number) => str(msg(msg(m, n), 1), 1)?.trim() || undefined;

export interface RtAlert { id: string; periods: { start?: number; end?: number }[]; routes: string[]; stops: string[]; cause?: number; effect?: number; header?: string; description?: string; url?: string }
/** GTFS-realtime ServiceAlerts. */
export function serviceAlerts(buf: Buffer): RtAlert[] {
  const out: RtAlert[] = [];
  for (const e of pb(buf).get(2) ?? []) {
    if (!Buffer.isBuffer(e)) continue;
    const ent = pb(e), a = msg(ent, 5); if (!a) continue;
    const periods = (a.get(1) ?? []).filter(Buffer.isBuffer).map((p) => { const q = pb(p), s = num(q, 1), t = num(q, 2); return { start: s ? s * 1000 : undefined, end: t ? t * 1000 : undefined }; });
    const sel = (a.get(5) ?? []).filter(Buffer.isBuffer).map(pb);
    out.push({
      id: str(ent, 1) ?? '', periods, routes: sel.map((q) => str(q, 2) ?? str(msg(q, 4), 5)).filter((r): r is string => !!r), stops: sel.map((q) => str(q, 5)).filter((r): r is string => !!r),
      cause: num(a, 6), effect: num(a, 7), url: text(a, 8), header: text(a, 10), description: text(a, 11),
    });
  }
  return out;
}

export interface RtTripUpdate { trip?: string; route?: string; vehicle?: string; /** seconds behind schedule, negative when early */ delay?: number }
/** GTFS-realtime TripUpdates, reduced to each trip's delay: the trip's own, else at its next stop. */
export function tripUpdates(buf: Buffer): RtTripUpdate[] {
  const out: RtTripUpdate[] = [];
  for (const e of pb(buf).get(2) ?? []) {
    if (!Buffer.isBuffer(e)) continue;
    const u = msg(pb(e), 3); if (!u) continue;
    const trip = msg(u, 1), next = u.get(2)?.find(Buffer.isBuffer), s = next && pb(next as Buffer);
    out.push({ trip: str(trip, 1), route: str(trip, 5), vehicle: str(msg(u, 3), 1), delay: num(u, 5) ?? num(msg(s, 2), 1) ?? num(msg(s, 3), 1) });
  }
  return out;
}

/** Read selected files from a GTFS zip (central directory, stored or deflated; no zip64). */
export function unzip(buf: Buffer, names: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  let e = buf.length - 22; while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not a zip file');
  let p = buf.readUInt32LE(e + 16); const n = buf.readUInt16LE(e + 10);
  for (let k = 0; k < n && buf.readUInt32LE(p) === 0x02014b50; k++) {
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nl);
    if (names.includes(name)) {
      const data = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28), body = buf.subarray(data, data + size);
      out[name] = (method === 8 ? inflateRawSync(body, { maxOutputLength: 50e6 }) : body).toString('utf8');
    }
    p += 46 + nl + xl + cl;
  }
  return out;
}

export interface GtfsRoute { name: string; color?: string; /** route_short_name, the number or letter riders use */ short?: string; /** GTFS route_type */ type?: number }
export interface GtfsStop { name: string; lat: number; lon: number }
export function gtfsStops(zip: Buffer): Record<string, GtfsStop> {
  const f = unzip(zip, ['stops.txt']), out: Record<string, GtfsStop> = {};
  for (const r of csv(f['stops.txt'] ?? '')) { const lat = +r.stop_lat, lon = +r.stop_lon; if (r.stop_id && Number.isFinite(lat) && Number.isFinite(lon) && (lat || lon)) out[r.stop_id] = { name: r.stop_name, lat, lon }; }
  return out;
}

export function gtfsRoutes(zip: Buffer): Record<string, GtfsRoute> {
  const f = unzip(zip, ['routes.txt']), out: Record<string, GtfsRoute> = {};
  for (const r of csv(f['routes.txt'] ?? '')) out[r.route_id] = { name: r.route_long_name || r.route_short_name, color: /^[0-9a-f]{6}$/i.test(r.route_color) ? '#' + r.route_color : undefined, short: r.route_short_name || undefined, type: r.route_type === '' || r.route_type == null ? undefined : +r.route_type };
  return out;
}
