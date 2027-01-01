import { Coordinate } from '../shared/coordinate.js';
import { projectPointOntoSegment } from '../shared/geometry.js';
import { Spot, SpotCandidate } from './spot.js';

export interface SpotRecommendationOptions {
  readonly maxResults: number;
  readonly maxDetourMeters: number;
}

/**
 * Pure domain policy for filtering, scoring, and distributing cycling rest stops
 * evenly along a route rather than clustering them near the start.
 */
export class SpotRecommendationPolicy {
  selectBestSpots(
    routePath: readonly Coordinate[],
    candidates: readonly SpotCandidate[],
    options: SpotRecommendationOptions,
  ): Spot[] {
    if (routePath.length === 0 || candidates.length === 0) {
      return [];
    }

    // Build cumulative distances along route
    const cumulativeDistances: number[] = [0];
    for (let i = 1; i < routePath.length; i++) {
      const prevDist = cumulativeDistances[i - 1]!;
      cumulativeDistances.push(
        prevDist + routePath[i - 1]!.distanceTo(routePath[i]!).meters,
      );
    }
    const totalLengthM = Math.max(
      1,
      cumulativeDistances[cumulativeDistances.length - 1]!,
    );

    // Deduplicate by ID and project each candidate onto the route
    const uniqueById = new Map<string, SpotCandidate>();
    for (const candidate of candidates) {
      if (!uniqueById.has(candidate.id)) {
        uniqueById.set(candidate.id, candidate);
      }
    }

    const enriched: Array<{ spot: Spot; score: number }> = [];
    for (const candidate of uniqueById.values()) {
      const projection = this.projectOntoRoute(
        candidate.location,
        routePath,
        cumulativeDistances,
      );

      if (projection.detourDistanceM > options.maxDetourMeters) {
        continue;
      }

      const spot: Spot = {
        ...candidate,
        distanceFromStartM: Math.round(projection.distanceFromStartM),
        detourDistanceM: Math.round(projection.detourDistanceM),
      };

      const score = this.computeScore(
        spot,
        totalLengthM,
        options.maxDetourMeters,
      );
      enriched.push({ spot, score });
    }

    if (enriched.length === 0) {
      return [];
    }

    // Partition route into buckets so stops are distributed along the ride
    const bucketCount = Math.min(5, Math.max(1, options.maxResults));
    const buckets: Array<Array<{ spot: Spot; score: number }>> = Array.from(
      { length: bucketCount },
      () => [],
    );

    for (const item of enriched) {
      const ratio = item.spot.distanceFromStartM / totalLengthM;
      const bucketIndex = Math.min(
        bucketCount - 1,
        Math.floor(ratio * bucketCount),
      );
      buckets[bucketIndex]!.push(item);
    }

    for (const bucket of buckets) {
      bucket.sort((a, b) => b.score - a.score);
    }

    // Round-robin pick highest-scored spots across buckets
    const selected: Spot[] = [];
    const selectedIds = new Set<string>();
    let round = 0;

    while (selected.length < options.maxResults) {
      let pickedInRound = false;
      for (const bucket of buckets) {
        const item = bucket[round];
        if (item && !selectedIds.has(item.spot.id)) {
          selected.push(item.spot);
          selectedIds.add(item.spot.id);
          pickedInRound = true;
          if (selected.length >= options.maxResults) {
            break;
          }
        }
      }
      if (!pickedInRound) {
        break;
      }
      round++;
    }

    // Sort final output chronologically along the ride
    return selected.sort((a, b) => a.distanceFromStartM - b.distanceFromStartM);
  }

  private projectOntoRoute(
    location: Coordinate,
    routePath: readonly Coordinate[],
    cumulativeDistances: readonly number[],
  ): { distanceFromStartM: number; detourDistanceM: number } {
    if (routePath.length === 1) {
      return {
        distanceFromStartM: 0,
        detourDistanceM: location.distanceTo(routePath[0]!).meters,
      };
    }

    let minDetour = Number.POSITIVE_INFINITY;
    let bestDistanceFromStart = 0;

    for (let i = 0; i < routePath.length - 1; i++) {
      const segStart = routePath[i]!;
      const segEnd = routePath[i + 1]!;
      const { distanceMeters, t } = projectPointOntoSegment(
        location,
        segStart,
        segEnd,
      );
      if (distanceMeters < minDetour) {
        minDetour = distanceMeters;
        const segStartDist = cumulativeDistances[i]!;
        const segEndDist = cumulativeDistances[i + 1]!;
        bestDistanceFromStart = segStartDist + t * (segEndDist - segStartDist);
      }
    }

    return {
      distanceFromStartM: bestDistanceFromStart,
      detourDistanceM: minDetour,
    };
  }

  private computeScore(
    spot: Spot,
    totalLengthM: number,
    maxDetourMeters: number,
  ): number {
    const ratingScore =
      spot.rating * Math.log10(Math.max(1, spot.userRatingCount) + 1);
    const detourPenalty =
      (spot.detourDistanceM / Math.max(1, maxDetourMeters)) * 2.5;
    const openBonus =
      spot.openNow === true ? 1.0 : spot.openNow === false ? -0.5 : 0;

    // Slight bonus for mid-ride rest zone (30% - 75% of the ride)
    const progress = spot.distanceFromStartM / totalLengthM;
    const midRideBonus = progress >= 0.3 && progress <= 0.75 ? 0.8 : 0;

    return ratingScore - detourPenalty + openBonus + midRideBonus;
  }
}
