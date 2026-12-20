import { describe, expect, it } from "vitest";
import { check, CITY } from "../shared/city.ts";

/** A city can choose where its first view starts and how long the flight in takes; a typo must fail at startup, not fly the camera off. */
describe("the opening flight settings", () => {
  it("accepts a start pose and a flight time", () => {
    expect(() => check({ ...CITY, view: { ...CITY.view, from: { dist: 90000, tilt: 89 }, flySeconds: 10 } }, CITY.id)).not.toThrow();
  });
  it("rejects an unknown pose field, a non-number, or an absurd flight time", () => {
    expect(() => check({ ...CITY, view: { ...CITY.view, from: { height: 5 } } }, CITY.id)).toThrow(/view.from/);
    expect(() => check({ ...CITY, view: { ...CITY.view, from: { tilt: "89" } } }, CITY.id)).toThrow(/view.from/);
    expect(() => check({ ...CITY, view: { ...CITY.view, flySeconds: 120 } }, CITY.id)).toThrow(/flySeconds/);
  });
});
