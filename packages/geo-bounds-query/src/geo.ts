const EARTH_RADIUS_KM = 6371.0088;
const KM_PER_MILE = 1.609344;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export interface Coordinates {
  lat: number;
  lng: number;
}

export interface BoundingBox {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
  crossesAntimeridian: boolean;
}

export interface RadiusMatch<T> {
  item: T;
  distanceKm: number;
}

export class InvalidCoordinatesError extends Error {
  readonly coordinates: Coordinates;

  constructor(coordinates: Coordinates, message?: string) {
    super(
      message ??
        `Invalid coordinates: lat=${coordinates.lat}, lng=${coordinates.lng} (expected lat in [-90, 90], lng in [-180, 180])`,
    );
    this.name = "InvalidCoordinatesError";
    this.coordinates = coordinates;
  }
}

/**
 * Validates that latitude is in `[-90, 90]` and longitude is in `[-180, 180]`.
 * Throws `InvalidCoordinatesError` on invalid or non-finite values.
 */
export function validateCoordinates(coords: Coordinates): Coordinates {
  const { lat, lng } = coords;
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    throw new InvalidCoordinatesError(coords);
  }
  return coords;
}

export function kmToMiles(km: number): number {
  return km / KM_PER_MILE;
}

export function milesToKm(miles: number): number {
  return miles * KM_PER_MILE;
}

/**
 * Computes a latitude/longitude bounding box around `center` for `radiusKm`,
 * handling polar clamping and antimeridian (`±180°`) wrapping.
 */
export function getBoundingBox(center: Coordinates, radiusKm: number): BoundingBox {
  validateCoordinates(center);
  if (!Number.isFinite(radiusKm) || radiusKm < 0) {
    throw new RangeError(`radiusKm must be a non-negative finite number, received ${radiusKm}`);
  }

  const angularRadius = radiusKm / EARTH_RADIUS_KM;
  const latRad = center.lat * DEG_TO_RAD;
  const latDelta = angularRadius * RAD_TO_DEG;

  const minLat = Math.max(-90, center.lat - latDelta);
  const maxLat = Math.min(90, center.lat + latDelta);

  if (minLat <= -90 || maxLat >= 90) {
    return {
      minLat,
      maxLat,
      minLng: -180,
      maxLng: 180,
      crossesAntimeridian: false,
    };
  }

  const sinRatio = Math.sin(angularRadius) / Math.cos(latRad);
  if (sinRatio >= 1) {
    return {
      minLat,
      maxLat,
      minLng: -180,
      maxLng: 180,
      crossesAntimeridian: false,
    };
  }

  const lngDelta = Math.asin(sinRatio) * RAD_TO_DEG;
  const rawMinLng = center.lng - lngDelta;
  const rawMaxLng = center.lng + lngDelta;

  if (rawMinLng < -180) {
    return {
      minLat,
      maxLat,
      minLng: rawMinLng + 360,
      maxLng: rawMaxLng,
      crossesAntimeridian: true,
    };
  }

  if (rawMaxLng > 180) {
    return {
      minLat,
      maxLat,
      minLng: rawMinLng,
      maxLng: rawMaxLng - 360,
      crossesAntimeridian: true,
    };
  }

  return {
    minLat,
    maxLat,
    minLng: rawMinLng,
    maxLng: rawMaxLng,
    crossesAntimeridian: false,
  };
}

/**
 * Computes great-circle distance in kilometers between two coordinates using Haversine.
 */
export function haversineDistanceKm(pointA: Coordinates, pointB: Coordinates): number {
  validateCoordinates(pointA);
  validateCoordinates(pointB);

  const dLat = (pointB.lat - pointA.lat) * DEG_TO_RAD;
  const dLng = (pointB.lng - pointA.lng) * DEG_TO_RAD;
  const lat1 = pointA.lat * DEG_TO_RAD;
  const lat2 = pointB.lat * DEG_TO_RAD;

  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const a = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return EARTH_RADIUS_KM * c;
}

function isInsideBoundingBox(coords: Coordinates, box: BoundingBox): boolean {
  if (coords.lat < box.minLat || coords.lat > box.maxLat) return false;
  if (box.crossesAntimeridian) {
    return coords.lng >= box.minLng || coords.lng <= box.maxLng;
  }
  return coords.lng >= box.minLng && coords.lng <= box.maxLng;
}

/**
 * Filters items within `radiusKm` of `center` using a fast bounding-box pre-filter
 * followed by exact Haversine verification, returning matches sorted nearest-first.
 */
export function filterAndSortByRadius<T>(
  items: ReadonlyArray<T>,
  center: Coordinates,
  radiusKm: number,
  getCoords: (item: T) => Coordinates,
): RadiusMatch<T>[] {
  const box = getBoundingBox(center, radiusKm);
  const matches: RadiusMatch<T>[] = [];

  for (const item of items) {
    const coords = validateCoordinates(getCoords(item));
    if (!isInsideBoundingBox(coords, box)) continue;

    const distanceKm = haversineDistanceKm(center, coords);
    if (distanceKm <= radiusKm) {
      matches.push({ item, distanceKm });
    }
  }

  matches.sort((a, b) => a.distanceKm - b.distanceKm);
  return matches;
}
