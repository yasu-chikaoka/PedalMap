import { Coordinate } from '../shared/coordinate.js';
import { countSharpTurnsPerKm } from '../shared/geometry.js';
import { BikeType } from './routePreferences.js';
import { RoadQualityMetrics } from './routingEnginePort.js';

export interface RouteSafetyAssessment {
  /** 0..100 higher is safer */
  readonly safetyScore: number;
  /** Normalized cost penalty added transparently inside RouteCostCalculator */
  readonly riskPenalty: number;
  /** True when the route contains significant safety hazards worth seeking alternatives */
  readonly requiresSaferAlternative: boolean;
}

/**
 * Pure domain policy that evaluates cycling route safety behind the scenes:
 * - High-speed / multi-lane / arterial motorways without shoulders or bike lanes
 * - Low-visibility roads (tunnels, narrow alleys, high-density blind backstreets, blind curves)
 * - Surface hazard for narrow-tire bikes (road / hybrid)
 */
export class RouteSafetyPolicy {
  private static readonly WEIGHT_HIGH_SPEED_CAR = 0.85;
  private static readonly WEIGHT_LOW_VISIBILITY = 0.7;
  private static readonly WEIGHT_TUNNEL = 2.2;
  private static readonly WEIGHT_BLIND_CURVES = 0.18;
  private static readonly WEIGHT_POOR_SURFACE_ROAD_BIKE = 0.45;

  evaluate(
    roadQuality: RoadQualityMetrics | null | undefined,
    path: readonly Coordinate[],
    distanceMeters: number,
    bikeType: BikeType,
  ): RouteSafetyAssessment {
    if (!roadQuality) {
      return {
        safetyScore: 80,
        riskPenalty: 0,
        requiresSaferAlternative: false,
      };
    }

    const highSpeedCarRatio =
      roadQuality.highSpeedCarRoadRatio ?? roadQuality.arterialRatio;
    const lowVisibilityRatio = roadQuality.lowVisibilityRatio ?? 0;
    const tunnelRatio = roadQuality.tunnelRatio ?? 0;
    const poorSurfaceRatio = roadQuality.poorSurfaceRatio ?? 0;

    // Blind curve density (sharp turns >= 70 deg per km) with latitude-corrected angles
    const blindCurveDensity = countSharpTurnsPerKm(path, distanceMeters, 70);
    const excessBlindCurves = Math.max(0, blindCurveDensity - 1.2);

    let penalty =
      RouteSafetyPolicy.WEIGHT_HIGH_SPEED_CAR * highSpeedCarRatio +
      RouteSafetyPolicy.WEIGHT_LOW_VISIBILITY * lowVisibilityRatio +
      RouteSafetyPolicy.WEIGHT_TUNNEL * tunnelRatio +
      RouteSafetyPolicy.WEIGHT_BLIND_CURVES * excessBlindCurves;

    if (bikeType === 'road' || bikeType === 'hybrid') {
      penalty +=
        RouteSafetyPolicy.WEIGHT_POOR_SURFACE_ROAD_BIKE * poorSurfaceRatio;
    }

    // Map penalty smoothly into 0..100 safety score
    const safetyScore = Math.max(
      0,
      Math.min(100, Math.round(100 - penalty * 65)),
    );

    const requiresSaferAlternative =
      highSpeedCarRatio >= 0.22 ||
      tunnelRatio > 0.005 ||
      lowVisibilityRatio >= 0.25;

    return {
      safetyScore,
      riskPenalty: penalty,
      requiresSaferAlternative,
    };
  }
}
