import { Coordinate } from './coordinate.js';
import { ValidationDomainError } from './errors.js';

export type PolylinePrecision = 5 | 6;

function encodeSignedNumber(num: number): string {
  let sgn = num << 1;
  if (num < 0) {
    sgn = ~sgn;
  }
  let encoded = '';
  while (sgn >= 0x20) {
    encoded += String.fromCharCode((0x20 | (sgn & 0x1f)) + 63);
    sgn >>= 5;
  }
  encoded += String.fromCharCode(sgn + 63);
  return encoded;
}

function perpendicularDistanceMeters(
  point: Coordinate,
  lineStart: Coordinate,
  lineEnd: Coordinate,
): number {
  const latScale = 111_320;
  const lonScale = 111_320 * Math.cos((lineStart.lat * Math.PI) / 180);

  const px = (point.lon - lineStart.lon) * lonScale;
  const py = (point.lat - lineStart.lat) * latScale;
  const dx = (lineEnd.lon - lineStart.lon) * lonScale;
  const dy = (lineEnd.lat - lineStart.lat) * latScale;

  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) {
    return Math.hypot(px, py);
  }

  const t = Math.max(0, Math.min(1, (px * dx + py * dy) / lengthSq));
  const projX = t * dx;
  const projY = t * dy;
  return Math.hypot(px - projX, py - projY);
}

function douglasPeucker(
  points: readonly Coordinate[],
  toleranceMeters: number,
): Coordinate[] {
  if (points.length <= 2) {
    return [...points];
  }

  const first = points[0]!;
  const last = points[points.length - 1]!;
  let maxDist = 0;
  let maxIndex = 0;

  for (let i = 1; i < points.length - 1; i++) {
    const dist = perpendicularDistanceMeters(points[i]!, first, last);
    if (dist > maxDist) {
      maxDist = dist;
      maxIndex = i;
    }
  }

  if (maxDist > toleranceMeters) {
    const left = douglasPeucker(points.slice(0, maxIndex + 1), toleranceMeters);
    const right = douglasPeucker(points.slice(maxIndex), toleranceMeters);
    return [...left.slice(0, -1), ...right];
  }

  return [first, last];
}

export class EncodedPolyline {
  private constructor(
    public readonly value: string,
    public readonly precision: PolylinePrecision,
  ) {}

  static fromPrecision5(value: string): EncodedPolyline {
    if (!value) {
      throw new ValidationDomainError('Encoded polyline cannot be empty');
    }
    return new EncodedPolyline(value, 5);
  }

  static fromPrecision6(value: string): EncodedPolyline {
    if (!value) {
      throw new ValidationDomainError('Encoded polyline cannot be empty');
    }
    return new EncodedPolyline(value, 6);
  }

  static encode(
    coords: readonly Coordinate[],
    precision: PolylinePrecision = 5,
  ): EncodedPolyline {
    if (coords.length === 0) {
      throw new ValidationDomainError('Cannot encode empty coordinate list');
    }
    const factor = 10 ** precision;
    let prevLat = 0;
    let prevLon = 0;
    let output = '';

    for (const coord of coords) {
      const lat = Math.round(coord.lat * factor);
      const lon = Math.round(coord.lon * factor);
      output += encodeSignedNumber(lat - prevLat);
      output += encodeSignedNumber(lon - prevLon);
      prevLat = lat;
      prevLon = lon;
    }

    return new EncodedPolyline(output, precision);
  }

  decode(): Coordinate[] {
    const factor = 10 ** this.precision;
    const coords: Coordinate[] = [];
    let index = 0;
    let lat = 0;
    let lon = 0;

    while (index < this.value.length) {
      let result = 0;
      let shift = 0;
      let byte: number;
      do {
        if (index >= this.value.length) {
          throw new ValidationDomainError('Malformed encoded polyline');
        }
        byte = this.value.charCodeAt(index++) - 63;
        result |= (byte & 0x1f) << shift;
        shift += 5;
      } while (byte >= 0x20);
      lat += result & 1 ? ~(result >> 1) : result >> 1;

      result = 0;
      shift = 0;
      do {
        if (index >= this.value.length) {
          throw new ValidationDomainError('Malformed encoded polyline');
        }
        byte = this.value.charCodeAt(index++) - 63;
        result |= (byte & 0x1f) << shift;
        shift += 5;
      } while (byte >= 0x20);
      lon += result & 1 ? ~(result >> 1) : result >> 1;

      coords.push(Coordinate.create(lat / factor, lon / factor));
    }

    return coords;
  }

  toPrecision5(): EncodedPolyline {
    if (this.precision === 5) {
      return this;
    }
    return EncodedPolyline.encode(this.decode(), 5);
  }

  simplify(toleranceMeters: number): EncodedPolyline {
    const simplified = douglasPeucker(this.decode(), toleranceMeters);
    return EncodedPolyline.encode(simplified, this.precision);
  }
}
