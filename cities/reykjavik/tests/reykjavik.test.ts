import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { CITY, check } from '../../../shared/city.ts';
import { toLat, toLon } from '../../../shared/geo.ts';

const bake = JSON.parse(readFileSync(new URL('../bake.json', import.meta.url), 'utf8'));

describe('64° North — Reykjavík Reimagined', () => {
  it('has a valid, independently branded Icelandic city configuration', () => {
    expect(check(CITY, 'reykjavik')).toBe(CITY);
    expect(CITY.title).toBe('64° North — Reykjavík Reimagined');
    expect(CITY.units).toBe('metric');
    expect(CITY.tz).toBe('Atlantic/Reykjavik');
    expect(CITY.credit).toBe(true);
    expect(bake.osm).toBe('https://download.geofabrik.de/europe/iceland/iceland-latest.osm.pbf');
  });

  it('contains the capital region and saved view targets', () => {
    const { south, north, west, east } = CITY.bounds;
    const inside = (lat: number, lon: number) => lat > south && lat < north && lon > west && lon < east;
    // Representative points, not administrative boundaries.
    for (const [lat, lon] of [[64.1466, -21.9426], [64.165, -22.02195], [64.087, -21.92], [64.067, -21.95], [64.17, -21.69], [64.25, -21.7]]) {
      expect(inside(lat, lon)).toBe(true);
    }
    for (const [name, view] of CITY.places ?? []) {
      expect(inside(toLat(view.z!), toLon(view.x!)), name).toBe(true);
      expect(view.dist!, name).toBeGreaterThanOrEqual(220);
      expect(view.dist!, name).toBeLessThanOrEqual(130000);
      expect(view.tilt!, name).toBeGreaterThanOrEqual(12);
      expect(view.tilt!, name).toBeLessThanOrEqual(89);
    }
  });

  it('locates the landmark camera targets to within a metre of their reference coordinates', () => {
    const references: [string, number, number][] = [
      ['Hallgrímskirkja', 64.141716, -21.926638],
      ['Harpa', 64.150332, -21.932693],
      ['Tjörnin', 64.14444, -21.94250],
      ['Gamla höfnin — Old Harbour', 64.15167, -21.9421],
      ['Sólfarið — Sun Voyager waterfront', 64.14761, -21.92226],
      ['Perlan', 64.12925, -21.91903],
      ['Grótta lighthouse', 64.165, -22.02195],
    ];
    const views = new Map(CITY.places);
    for (const [name, lat, lon] of references) {
      const v = views.get(name);
      expect(v, name).toBeDefined();
      expect(Math.abs(toLat(v!.z!) - lat), name).toBeLessThan(0.00001);
      expect(Math.abs(toLon(v!.x!) - lon), name).toBeLessThan(0.00002);
    }
  });

  it('uses Reykjavík Domestic Airport within the city and does not enable unauthorized transit feeds', () => {
    expect(CITY.airport?.icao).toBe('BIRK');
    expect(CITY.airport?.lat).toBeGreaterThan(CITY.bounds.south);
    expect(CITY.airport?.lat).toBeLessThan(CITY.bounds.north);
    expect(CITY.airport?.lon).toBeGreaterThan(CITY.bounds.west);
    expect(CITY.airport?.lon).toBeLessThan(CITY.bounds.east);
    expect(CITY.airport?.runways?.length).toBe(2);
    expect(CITY.transit ?? []).toEqual([]);
    expect(bake.gtfs).toEqual([]);
    expect(bake.fresh).toContain('Tjörnin');
  });
});
