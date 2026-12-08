import { describe, expect, it } from "vitest";
import {
  filterAndSortByRadius,
  getBoundingBox,
  haversineDistanceKm,
  InvalidCoordinatesError,
  kmToMiles,
  milesToKm,
  validateCoordinates,
} from "../src/index.js";

describe("validateCoordinates & unit conversions", () => {
  it("accepts valid coordinates and rejects out-of-range or NaN values", () => {
    expect(validateCoordinates({ lat: -6.2088, lng: 106.8456 })).toEqual({
      lat: -6.2088,
      lng: 106.8456,
    });

    expect(() => validateCoordinates({ lat: 91, lng: 0 })).toThrow(InvalidCoordinatesError);
    expect(() => validateCoordinates({ lat: 0, lng: -181 })).toThrow(InvalidCoordinatesError);
    expect(() => validateCoordinates({ lat: Number.NaN, lng: 10 })).toThrow(
      InvalidCoordinatesError,
    );
  });

  it("converts between kilometers and miles", () => {
    expect(kmToMiles(10)).toBeCloseTo(6.21371, 4);
    expect(milesToKm(6.213711922)).toBeCloseTo(10, 4);
  });
});

describe("haversineDistanceKm", () => {
  it("computes accurate city-to-city great-circle distances", () => {
    const jakarta = { lat: -6.2088, lng: 106.8456 };
    const bandung = { lat: -6.9175, lng: 107.6191 };
    const distance = haversineDistanceKm(jakarta, bandung);

    expect(distance).toBeGreaterThan(110);
    expect(distance).toBeLessThan(125);
    expect(haversineDistanceKm(jakarta, jakarta)).toBe(0);
  });
});

describe("getBoundingBox", () => {
  it("computes a bounding box around a center point", () => {
    const center = { lat: 37.7749, lng: -122.4194 };
    const box = getBoundingBox(center, 10);

    expect(box.crossesAntimeridian).toBe(false);
    expect(box.minLat).toBeLessThan(center.lat);
    expect(box.maxLat).toBeGreaterThan(center.lat);
    expect(box.minLng).toBeLessThan(center.lng);
    expect(box.maxLng).toBeGreaterThan(center.lng);
  });

  it("handles antimeridian wrapping near +/-180 longitude", () => {
    const fiji = { lat: -17.7134, lng: 179.5 };
    const box = getBoundingBox(fiji, 200);

    expect(box.crossesAntimeridian).toBe(true);
    expect(box.minLng).toBeGreaterThan(170);
    expect(box.maxLng).toBeLessThan(-170);
  });

  it("clamps longitude to [-180, 180] near the poles", () => {
    const northPole = { lat: 89.8, lng: 15 };
    const box = getBoundingBox(northPole, 100);

    expect(box.maxLat).toBe(90);
    expect(box.minLng).toBe(-180);
    expect(box.maxLng).toBe(180);
    expect(box.crossesAntimeridian).toBe(false);
  });
});

describe("filterAndSortByRadius", () => {
  it("filters within radius and sorts nearest-first", () => {
    const center = { lat: -6.2088, lng: 106.8456 };
    const places = [
      { name: "Far", lat: -6.9175, lng: 107.6191 }, // ~116 km
      { name: "Medium", lat: -6.28, lng: 106.85 }, // ~7.9 km
      { name: "Near", lat: -6.215, lng: 106.846 }, // ~0.7 km
    ];

    const results = filterAndSortByRadius(places, center, 15, (p) => ({ lat: p.lat, lng: p.lng }));
    expect(results.map((r) => r.item.name)).toEqual(["Near", "Medium"]);
    expect(results[0]!.distanceKm).toBeLessThan(results[1]!.distanceKm);
  });

  it("correctly filters points across the antimeridian", () => {
    const center = { lat: 0, lng: 179.9 };
    const points = [
      { id: "across", lat: 0, lng: -179.9 }, // ~22.2 km across 180°
      { id: "far", lat: 0, lng: 0 },
    ];

    const results = filterAndSortByRadius(points, center, 50, (p) => ({ lat: p.lat, lng: p.lng }));
    expect(results.map((r) => r.item.id)).toEqual(["across"]);
  });
});
