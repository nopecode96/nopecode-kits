# geo-bounds-query

**Sub-100ms nearby search for SQL & Prisma without heavy GIS extensions.**

Zero-dependency TypeScript geospatial helpers: coordinate validation, SQL-ready bounding box calculation (with polar clamping and antimeridian wrapping), Haversine distance, and two-phase radius filtering & sorting.

## Install

```bash
npm install geo-bounds-query
# or
pnpm add geo-bounds-query
```

## Quick Start (Prisma / SQL Pre-filter + Exact Sort)

```ts
import { filterAndSortByRadius, getBoundingBox } from "geo-bounds-query";

const center = { lat: -6.2088, lng: 106.8456 };
const radiusKm = 10;
const box = getBoundingBox(center, radiusKm);

// 1. Indexed SQL / Prisma bounding-box pre-filter
const candidates = await prisma.venue.findMany({
  where: {
    lat: { gte: box.minLat, lte: box.maxLat },
    ...(box.crossesAntimeridian
      ? { OR: [{ lng: { gte: box.minLng } }, { lng: { lte: box.maxLng } }] }
      : { lng: { gte: box.minLng, lte: box.maxLng } }),
  },
});

// 2. Exact Haversine filter + nearest-first sort
const nearby = filterAndSortByRadius(candidates, center, radiusKm, (v) => ({
  lat: v.lat,
  lng: v.lng,
}));
```

## API Reference

| Export | Kind | Description |
| --- | --- | --- |
| `getBoundingBox(center, radiusKm)` | Function | Returns `{ minLat, maxLat, minLng, maxLng, crossesAntimeridian }`. |
| `haversineDistanceKm(a, b)` | Function | Great-circle distance in kilometers between two coordinates. |
| `filterAndSortByRadius(items, center, radiusKm, getCoords)` | Function | Bounding-box pre-filter + Haversine check, sorted nearest-first. |
| `validateCoordinates(coords)` | Function | Validates `lat` in `[-90, 90]` and `lng` in `[-180, 180]`. |
| `kmToMiles(km)` / `milesToKm(miles)` | Function | Unit conversion helpers. |
| `InvalidCoordinatesError` | Error | Thrown on invalid or non-finite coordinates. |
