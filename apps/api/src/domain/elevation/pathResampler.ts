import { Coordinate } from '../shared/coordinate.js';

export interface ResampledPoint {
  readonly coordinate: Coordinate;
  readonly distanceFromStartM: number;
}

export class PathResampler {
  resample(
    path: readonly Coordinate[],
    intervalMeters = 50,
    maxPoints = 500,
  ): ResampledPoint[] {
    if (path.length === 0) {
      return [];
    }
    if (path.length === 1) {
      return [{ coordinate: path[0]!, distanceFromStartM: 0 }];
    }

    // Calculate total length to adjust effective interval if route is very long
    let totalLengthM = 0;
    const segLengths: number[] = [];
    for (let i = 1; i < path.length; i++) {
      const d = path[i - 1]!.distanceTo(path[i]!).meters;
      segLengths.push(d);
      totalLengthM += d;
    }

    const effectiveInterval = Math.max(
      intervalMeters,
      totalLengthM / Math.max(1, maxPoints - 1),
    );

    const result: ResampledPoint[] = [
      { coordinate: path[0]!, distanceFromStartM: 0 },
    ];

    let nextTargetM = effectiveInterval;
    let accumulatedM = 0;

    for (let i = 1; i < path.length; i++) {
      const prev = path[i - 1]!;
      const curr = path[i]!;
      const segLen = segLengths[i - 1]!;

      if (segLen <= 0) {
        continue;
      }

      while (
        accumulatedM + segLen >= nextTargetM &&
        result.length < maxPoints - 1
      ) {
        const ratio = (nextTargetM - accumulatedM) / segLen;
        const lat = prev.lat + (curr.lat - prev.lat) * ratio;
        const lon = prev.lon + (curr.lon - prev.lon) * ratio;
        result.push({
          coordinate: Coordinate.create(lat, lon),
          distanceFromStartM: Math.round(nextTargetM),
        });
        nextTargetM += effectiveInterval;
      }

      accumulatedM += segLen;
    }

    // Always include final point
    const lastCoord = path[path.length - 1]!;
    const lastAdded = result[result.length - 1]!;
    if (!lastAdded.coordinate.equals(lastCoord, 1e-7)) {
      result.push({
        coordinate: lastCoord,
        distanceFromStartM: Math.round(totalLengthM),
      });
    }

    return result;
  }
}
