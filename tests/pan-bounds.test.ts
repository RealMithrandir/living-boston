import { describe, expect, it } from "vitest";
import { CITY } from "../shared/city.ts";
import { toX, toZ } from "../shared/geo.ts";
import { PAN } from "../web/src/engine/camera.ts";

/**
 * The view must be able to reach every corner of the city it shows. The limits were once fixed numbers tuned on Boston, so a city
 * with wider bounds (Kansas City with all of Johnson County) could not be panned to a third of its own map.
 */
describe("how far the view can be moved", () => {
  it("reaches every corner of the city bounds, whatever the city", () => {
    const b = CITY.bounds;
    for (const [lat, lon] of [[b.north, b.west], [b.north, b.east], [b.south, b.west], [b.south, b.east]]) {
      expect(toX(lon)).toBeGreaterThanOrEqual(PAN.x0); expect(toX(lon)).toBeLessThanOrEqual(PAN.x1);
      expect(toZ(lat)).toBeGreaterThanOrEqual(PAN.z0); expect(toZ(lat)).toBeLessThanOrEqual(PAN.z1);
    }
  });
  it("stops a few kilometres past the edge, not anywhere", () => {
    expect(PAN.x0).toBeGreaterThan(toX(CITY.bounds.west) - 5000);
    expect(PAN.z1).toBeLessThan(toZ(CITY.bounds.south) + 5000);
  });
});
