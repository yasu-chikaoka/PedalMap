import { Coordinate } from './coordinate.js';

const DEG_TO_RAD = Math.PI / 180;
const METERS_PER_LAT_DEG = 111_320;

/**
 * Counts sharp direction changes (>= minAngleDeg) per kilometer along a path,
 * applying cos(lat) longitude scaling so angles are accurate at any latitude.
 */
export function countSharpTurnsPerKm(
  path: readonly Coordinate[],
  distanceMeters: number,
  minAngleDeg: number,
): number {
  if (path.length < 3 || distanceMeters < 500) {
    return 0;
  }

  let sharpTurns = 0;
  for (let i = 1; i < path.length - 1; i++) {
    const a = path[i - 1]!;
    const b = path[i]!;
    const c = path[i + 1]!;
    const lonScale = Math.cos(b.lat * DEG_TO_RAD);

    const v1x = (b.lon - a.lon) * lonScale;
    const v1y = b.lat - a.lat;
    const v2x = (c.lon - b.lon) * lonScale;
    const v2y = c.lat - b.lat;

    const m1 = Math.hypot(v1x, v1y);
    const m2 = Math.hypot(v2x, v2y);
    // Ignore tiny micro-segments (< ~1.5m) that introduce GPS/quantization jitter
    if (m1 > 1.5e-5 && m2 > 1.5e-5) {
      const cos = Math.max(
        -1,
        Math.min(1, (v1x * v2x + v1y * v2y) / (m1 * m2)),
      );
      const angleDeg = (Math.acos(cos) * 180) / Math.PI;
      if (angleDeg >= minAngleDeg) {
        sharpTurns++;
      }
    }
  }

  return sharpTurns / Math.max(1, distanceMeters / 1000);
}

/**
 * Projects a point onto the segment [segStart, segEnd] using local tangent-plane
 * coordinates with cos(lat) scaling. Returns perpendicular distance in meters
 * and interpolation parameter t in [0, 1].
 */
export function projectPointOntoSegment(
  point: Coordinate,
  segStart: Coordinate,
  segEnd: Coordinate,
): { distanceMeters: number; t: number } {
  const midLat = ((segStart.lat + segEnd.lat) / 2) * DEG_TO_RAD;
  const lonScale = METERS_PER_LAT_DEG * Math.cos(midLat);

  const px = (point.lon - segStart.lon) * lonScale;
  const py = (point.lat - segStart.lat) * METERS_PER_LAT_DEG;
  const dx = (segEnd.lon - segStart.lon) * lonScale;
  const dy = (segEnd.lat - segStart.lat) * METERS_PER_LAT_DEG;

  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) {
    return { distanceMeters: Math.hypot(px, py), t: 0 };
  }

  const t = Math.max(0, Math.min(1, (px * dx + py * dy) / lengthSq));
  const projX = t * dx;
  const projY = t * dy;
  return {
    distanceMeters: Math.hypot(px - projX, py - projY),
    t,
  };
}
