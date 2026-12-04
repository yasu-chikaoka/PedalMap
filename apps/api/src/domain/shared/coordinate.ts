import { Distance } from './distance.js';
import { ValidationDomainError } from './errors.js';

const EARTH_RADIUS_M = 6_371_000;
const DEG_TO_RAD = Math.PI / 180;
const LAT_DEG_TO_KM = (2 * Math.PI * (EARTH_RADIUS_M / 1000)) / 360;

export class Coordinate {
  private constructor(
    public readonly lat: number,
    public readonly lon: number,
  ) {}

  static create(lat: number, lon: number): Coordinate {
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      throw new ValidationDomainError(`Invalid latitude: ${lat}`);
    }
    if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
      throw new ValidationDomainError(`Invalid longitude: ${lon}`);
    }
    return new Coordinate(lat, lon);
  }

  distanceTo(other: Coordinate): Distance {
    const dLat = (other.lat - this.lat) * DEG_TO_RAD;
    const dLon = (other.lon - this.lon) * DEG_TO_RAD;
    const lat1 = this.lat * DEG_TO_RAD;
    const lat2 = other.lat * DEG_TO_RAD;

    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));

    return Distance.fromMeters(EARTH_RADIUS_M * c);
  }

  /**
   * Returns a new coordinate offset by east/north kilometers.
   * Clamps latitude/longitude to valid geographic bounds.
   */
  offsetByKm(eastKm: number, northKm: number): Coordinate {
    const cosLat = Math.max(0.01, Math.cos(this.lat * DEG_TO_RAD));
    const lonDegToKm = LAT_DEG_TO_KM * cosLat;
    const nextLat = Math.max(
      -85,
      Math.min(85, this.lat + northKm / LAT_DEG_TO_KM),
    );
    const nextLon = Math.max(
      -180,
      Math.min(180, this.lon + eastKm / lonDegToKm),
    );
    return Coordinate.create(nextLat, nextLon);
  }

  equals(other: Coordinate, epsilon = 1e-6): boolean {
    return (
      Math.abs(this.lat - other.lat) <= epsilon &&
      Math.abs(this.lon - other.lon) <= epsilon
    );
  }
}
