export type GeoPoint = {
  latitude: number;
  longitude: number;
};

export type GeoFenceCheckInput = {
  current: GeoPoint;
  allowed: Array<{
    id: string;
    name: string;
    latitude: number;
    longitude: number;
    radiusMeters: number;
  }>;
};

const EARTH_RADIUS_METERS = 6_371_000;

function toRadians(value: number) {
  return (value * Math.PI) / 180;
}

export function calculateDistanceMeters(a: GeoPoint, b: GeoPoint) {
  const dLat = toRadians(b.latitude - a.latitude);
  const dLon = toRadians(b.longitude - a.longitude);

  const lat1 = toRadians(a.latitude);
  const lat2 = toRadians(b.latitude);

  const haversine =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;

  const c = 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));

  return Math.round(EARTH_RADIUS_METERS * c);
}

export function getNearestAllowedLocation(input: GeoFenceCheckInput) {
  if (input.allowed.length === 0) {
    return null;
  }

  const distances = input.allowed.map((location) => {
    const distanceMeters = calculateDistanceMeters(input.current, {
      latitude: location.latitude,
      longitude: location.longitude
    });

    return {
      ...location,
      distanceMeters,
      withinAllowedArea: distanceMeters <= location.radiusMeters
    };
  });

  distances.sort((a, b) => a.distanceMeters - b.distanceMeters);

  return distances[0] ?? null;
}
