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

const MAX_DECODED_POINTS = 100_000;
const MAX_VARINT_SHIFT = 35;

/**
 * Iterative Douglas-Peucker simplification (safe against call-stack overflow
 * on very long polylines).
 */
export function simplifyCoordinates(
  points: readonly Coordinate[],
  toleranceMeters: number,
): Coordinate[] {
  if (points.length <= 2) {
    return [...points];
  }

  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;

  const stack: Array<[number, number]> = [[0, points.length - 1]];

  while (stack.length > 0) {
    const [startIdx, endIdx] = stack.pop()!;
    if (endIdx - startIdx <= 1) {
      continue;
    }

    const first = points[startIdx]!;
    const last = points[endIdx]!;
    let maxDist = 0;
    let maxIndex = startIdx;

    for (let i = startIdx + 1; i < endIdx; i++) {
      const dist = perpendicularDistanceMeters(points[i]!, first, last);
      if (dist > maxDist) {
        maxDist = dist;
        maxIndex = i;
      }
    }

    if (maxDist > toleranceMeters && maxIndex > startIdx && maxIndex < endIdx) {
      keep[maxIndex] = 1;
      stack.push([startIdx, maxIndex], [maxIndex, endIdx]);
    }
  }

  const result: Coordinate[] = [];
  for (let i = 0; i < points.length; i++) {
    if (keep[i] === 1) {
      result.push(points[i]!);
    }
  }
  return result;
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
      if (coords.length >= MAX_DECODED_POINTS) {
        throw new ValidationDomainError(
          `Polyline exceeds maximum allowed point count (${MAX_DECODED_POINTS})`,
        );
      }

      let result = 0;
      let shift = 0;
      let byte: number;
      do {
        if (index >= this.value.length || shift >= MAX_VARINT_SHIFT) {
          throw new ValidationDomainError('Malformed encoded polyline');
        }
        byte = this.value.charCodeAt(index++) - 63;
        if (byte < 0) {
          throw new ValidationDomainError('Malformed encoded polyline');
        }
        result |= (byte & 0x1f) << shift;
        shift += 5;
      } while (byte >= 0x20);
      lat += result & 1 ? ~(result >> 1) : result >> 1;

      result = 0;
      shift = 0;
      do {
        if (index >= this.value.length || shift >= MAX_VARINT_SHIFT) {
          throw new ValidationDomainError('Malformed encoded polyline');
        }
        byte = this.value.charCodeAt(index++) - 63;
        if (byte < 0) {
          throw new ValidationDomainError('Malformed encoded polyline');
        }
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
    const simplified = simplifyCoordinates(this.decode(), toleranceMeters);
    return EncodedPolyline.encode(simplified, this.precision);
  }
}
