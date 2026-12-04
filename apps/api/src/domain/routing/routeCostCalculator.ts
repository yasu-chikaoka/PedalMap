import { Coordinate } from '../shared/coordinate.js';
import { RoutePreferences } from './routePreferences.js';
import { RoadQualityMetrics } from './routingEnginePort.js';

export interface RouteEvaluationMetrics {
  readonly distanceMeters: number;
  readonly elevationGainMeters: number;
  readonly path: readonly Coordinate[];
  readonly roadQuality?: RoadQualityMetrics | null;
}

export class RouteCostCalculator {
  private static readonly WEIGHT_DISTANCE = 1.0;
  private static readonly WEIGHT_ELEVATION = 1.4;
  private static readonly WEIGHT_BACKTRACK = 0.6;
  private static readonly WEIGHT_CYCLEWAY_BONUS = 0.55;
  private static readonly WEIGHT_ARTERIAL_PENALTY = 0.45;

  calculate(
    metrics: RouteEvaluationMetrics,
    preferences: RoutePreferences,
  ): number {
    let cost = 0;

    if (preferences.hasDistanceTarget) {
      const actualKm = metrics.distanceMeters / 1000;
      const distanceErrorRatio =
        Math.abs(actualKm - preferences.targetDistanceKm) /
        Math.max(preferences.targetDistanceKm, 1);
      cost += RouteCostCalculator.WEIGHT_DISTANCE * distanceErrorRatio;
    }

    if (preferences.hasElevationTarget) {
      const elevationErrorRatio =
        Math.abs(
          metrics.elevationGainMeters - preferences.targetElevationGainM,
        ) / Math.max(preferences.targetElevationGainM, 100);
      cost += RouteCostCalculator.WEIGHT_ELEVATION * elevationErrorRatio;
    }

    const backtrackRatio = this.estimateBacktrackRatio(metrics.path);
    cost += RouteCostCalculator.WEIGHT_BACKTRACK * backtrackRatio;

    if (metrics.roadQuality && preferences.roadPreference === 'cycleway') {
      // Reward dedicated cycleways/bike lanes/quiet roads and penalize busy arterials
      const qualityScore =
        metrics.roadQuality.cyclewayRatio * 0.7 +
        metrics.roadQuality.bikeFriendlyRatio * 0.3;
      cost -= RouteCostCalculator.WEIGHT_CYCLEWAY_BONUS * qualityScore;
      cost +=
        RouteCostCalculator.WEIGHT_ARTERIAL_PENALTY *
        metrics.roadQuality.arterialRatio;
    }

    return cost;
  }

  /**
   * Estimates how much of the route overlaps itself (undesirable out-and-back).
   * Quantizes coordinates to ~100m grid cells and measures revisit ratio.
   */
  private estimateBacktrackRatio(path: readonly Coordinate[]): number {
    if (path.length < 10) {
      return 0;
    }

    const seen = new Set<string>();
    let revisits = 0;
    let prevCell = '';

    for (const coord of path) {
      const cell = `${Math.round(coord.lat * 1000)}:${Math.round(coord.lon * 1000)}`;
      if (cell === prevCell) {
        continue;
      }
      if (seen.has(cell)) {
        revisits++;
      } else {
        seen.add(cell);
      }
      prevCell = cell;
    }

    const uniqueTransitions = seen.size + revisits;
    if (uniqueTransitions === 0) {
      return 0;
    }
    return revisits / uniqueTransitions;
  }
}
