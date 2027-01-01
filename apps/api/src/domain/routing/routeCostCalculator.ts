import { Coordinate } from '../shared/coordinate.js';
import { countSharpTurnsPerKm } from '../shared/geometry.js';
import { RoutePreferences } from './routePreferences.js';
import { RouteSafetyPolicy } from './routeSafetyPolicy.js';
import { RoadQualityMetrics } from './routingEnginePort.js';

export interface RouteEvaluationMetrics {
  readonly distanceMeters: number;
  readonly elevationGainMeters: number;
  readonly maxGradePct?: number;
  /** Resampled path used for backtrack estimation */
  readonly path: readonly Coordinate[];
  /** Optional finer-resolution decoded path used for accurate sharp-turn / blind-curve counts */
  readonly detailedPath?: readonly Coordinate[];
  /** Baseline distance when no explicit targetDistanceKm is set, to guard against runaway detours */
  readonly baselineDistanceMeters?: number | undefined;
  readonly roadQuality?: RoadQualityMetrics | null;
}

export class RouteCostCalculator {
  private static readonly WEIGHT_DISTANCE = 1.0;
  private static readonly WEIGHT_UNREQUESTED_DETOUR = 1.2;
  private static readonly WEIGHT_ELEVATION = 2.0;
  private static readonly WEIGHT_FLAT_CLIMB_PENALTY = 1.6;
  private static readonly WEIGHT_FLAT_STEEP_GRADE = 0.08;
  private static readonly WEIGHT_HILLY_CLIMB_BONUS = 1.5;
  private static readonly WEIGHT_BACKTRACK = 0.6;
  private static readonly WEIGHT_CYCLEWAY_BONUS = 0.65;
  private static readonly WEIGHT_CYCLEWAY_SHORTFALL = 2.6;
  private static readonly WEIGHT_ARTERIAL_PENALTY = 0.55;
  private static readonly WEIGHT_STEPS_PENALTY = 0.35;
  private static readonly WEIGHT_EXCESSIVE_TURNS = 0.25;
  private static readonly COMFORTABLE_TURNS_PER_KM = 1.8;

  constructor(private readonly safetyPolicy = new RouteSafetyPolicy()) {}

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
    } else if (
      !preferences.isLoop &&
      metrics.baselineDistanceMeters !== undefined &&
      metrics.baselineDistanceMeters > 0
    ) {
      // Prevent runaway detours (e.g. turning a 2km flat commute into a 15km detour)
      const ratio = metrics.distanceMeters / metrics.baselineDistanceMeters;
      const allowedDetourRatio =
        preferences.hillPreference === 'hilly' ? 2.0 : 1.5;
      if (ratio > allowedDetourRatio) {
        cost +=
          RouteCostCalculator.WEIGHT_UNREQUESTED_DETOUR *
          (ratio - allowedDetourRatio);
      }
    }

    if (preferences.hasElevationTarget) {
      const elevationErrorRatio =
        Math.abs(
          metrics.elevationGainMeters - preferences.targetElevationGainM,
        ) / Math.max(preferences.targetElevationGainM, 100);
      cost += RouteCostCalculator.WEIGHT_ELEVATION * elevationErrorRatio;
    } else if (preferences.hillPreference === 'flat') {
      // Minimize cumulative climbing and avoid steep grades
      const km = Math.max(5, metrics.distanceMeters / 1000);
      const climbPer10Km = metrics.elevationGainMeters / (km / 10);
      cost +=
        RouteCostCalculator.WEIGHT_FLAT_CLIMB_PENALTY * (climbPer10Km / 100);
      const steepExcess = Math.max(0, (metrics.maxGradePct ?? 0) - 4.0);
      cost += RouteCostCalculator.WEIGHT_FLAT_STEEP_GRADE * steepExcess;
    } else if (preferences.hillPreference === 'hilly') {
      // Strongly reward routes with greater cumulative climbing
      const km = Math.max(5, metrics.distanceMeters / 1000);
      const climbPer10Km = metrics.elevationGainMeters / (km / 10);
      const climbScore = Math.min(2.0, climbPer10Km / 120);
      cost -= RouteCostCalculator.WEIGHT_HILLY_CLIMB_BONUS * climbScore;
    }

    const backtrackRatio = this.estimateBacktrackRatio(metrics.path);
    cost += RouteCostCalculator.WEIGHT_BACKTRACK * backtrackRatio;

    const turnPath = metrics.detailedPath ?? metrics.path;
    // Penalize zig-zag residential backstreets with excessive sharp turns per km
    const turnsPerKm = countSharpTurnsPerKm(
      turnPath,
      metrics.distanceMeters,
      55,
    );
    if (turnsPerKm > RouteCostCalculator.COMFORTABLE_TURNS_PER_KM) {
      cost +=
        RouteCostCalculator.WEIGHT_EXCESSIVE_TURNS *
        (turnsPerKm - RouteCostCalculator.COMFORTABLE_TURNS_PER_KM);
    }

    if (metrics.roadQuality) {
      // Penalize staircases requiring bike-carry (especially for road/hybrid bikes)
      if (metrics.roadQuality.stepsCount > 0) {
        cost +=
          RouteCostCalculator.WEIGHT_STEPS_PENALTY *
          metrics.roadQuality.stepsCount;
      }

      if (preferences.hasCyclewayRatioTarget) {
        // Match requested ratio on BOTH sides (under-shoot slightly heavier than over-shoot)
        const actualPct = metrics.roadQuality.bikeFriendlyRatio * 100;
        const diff = preferences.targetCyclewayRatioPct - actualPct;
        const normalizedError =
          diff >= 0
            ? (diff / 100) * RouteCostCalculator.WEIGHT_CYCLEWAY_SHORTFALL
            : (-diff / 100) *
              (RouteCostCalculator.WEIGHT_CYCLEWAY_SHORTFALL * 0.75);
        cost += normalizedError;
      } else if (preferences.roadPreference === 'cycleway') {
        // When no explicit percentage is set, maximize cycleway quality
        const qualityScore =
          metrics.roadQuality.cyclewayRatio * 0.75 +
          metrics.roadQuality.bikeFriendlyRatio * 0.25;
        cost -= RouteCostCalculator.WEIGHT_CYCLEWAY_BONUS * qualityScore;
        cost +=
          RouteCostCalculator.WEIGHT_ARTERIAL_PENALTY *
          metrics.roadQuality.arterialRatio;
      }

      // Behind-the-scenes safety policy: always favor safer routes (avoiding high-speed motorways,
      // tunnels, and low-visibility alleys/blind corners) without breaking user preferences.
      const safety = this.safetyPolicy.evaluate(
        metrics.roadQuality,
        turnPath,
        metrics.distanceMeters,
        preferences.bikeType,
      );
      const safetyWeight = preferences.roadPreference === 'direct' ? 0.45 : 1.0;
      cost += safety.riskPenalty * safetyWeight;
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
