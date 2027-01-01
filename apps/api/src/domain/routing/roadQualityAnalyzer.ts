import { RoadQualityMetrics } from './routingEnginePort.js';

/**
 * Infrastructure-agnostic road edge attributes used by pure domain policies
 * to evaluate cycling comfort and road safety.
 */
export interface RoadEdgeAttributes {
  readonly lengthKm: number;
  readonly use?: string | undefined;
  readonly cycleLane?: string | undefined;
  readonly bicycleNetwork?: number | undefined;
  readonly roadClass?: string | undefined;
  readonly speedLimitKmh?: number | undefined;
  readonly laneCount?: number | undefined;
  readonly hasShoulder?: boolean | undefined;
  readonly isTunnel?: boolean | undefined;
  readonly density?: number | undefined;
  readonly surface?: string | undefined;
}

/**
 * Pure domain service that classifies road segments and computes cycling
 * comfort and hazard ratios independently of any routing engine adapter.
 */
export class RoadQualityAnalyzer {
  analyze(edges: readonly RoadEdgeAttributes[]): RoadQualityMetrics | null {
    if (edges.length === 0) {
      return null;
    }

    let totalKm = 0;
    let cyclewayKm = 0;
    let quietRoadKm = 0;
    let residentialKm = 0;
    let arterialKm = 0;
    let highSpeedCarKm = 0;
    let lowVisibilityKm = 0;
    let tunnelKm = 0;
    let poorSurfaceKm = 0;
    let stepsCount = 0;

    for (const edge of edges) {
      const len = edge.lengthKm;
      if (!Number.isFinite(len) || len <= 0) continue;
      totalKm += len;

      if (edge.use === 'steps') {
        stepsCount++;
        continue;
      }

      const hasBikeLane =
        edge.cycleLane !== undefined && edge.cycleLane !== 'none';
      const isDedicatedCycle =
        edge.use === 'cycleway' ||
        edge.use === 'path' ||
        edge.use === 'bridleway' ||
        hasBikeLane ||
        (edge.bicycleNetwork !== undefined && edge.bicycleNetwork > 0);

      const isArterial =
        edge.roadClass === 'primary' ||
        edge.roadClass === 'trunk' ||
        edge.roadClass === 'motorway';

      if (isDedicatedCycle) {
        cyclewayKm += len;
      } else if (
        edge.use === 'living_street' ||
        edge.roadClass === 'unclassified' ||
        edge.roadClass === 'service_other'
      ) {
        quietRoadKm += len;
      } else if (edge.roadClass === 'residential') {
        residentialKm += len;
      } else if (isArterial) {
        arterialKm += len;
      }

      const speedLimit = edge.speedLimitKmh ?? 0;
      const laneCount = edge.laneCount ?? 1;
      const hasShoulder = edge.hasShoulder === true;
      const isMotorRamp = edge.use === 'ramp' || edge.use === 'turn_channel';

      if (
        !isDedicatedCycle &&
        (isArterial ||
          isMotorRamp ||
          (speedLimit >= 50 && !hasShoulder) ||
          (laneCount >= 3 && !hasShoulder))
      ) {
        highSpeedCarKm += len;
      }

      if (edge.isTunnel === true) {
        tunnelKm += len;
        lowVisibilityKm += len;
      } else if (
        edge.use === 'alley' ||
        edge.use === 'parking_aisle' ||
        edge.use === 'driveway' ||
        ((edge.density ?? 0) >= 13 &&
          (edge.roadClass === 'residential' ||
            edge.roadClass === 'service_other') &&
          !hasShoulder &&
          !isDedicatedCycle)
      ) {
        lowVisibilityKm += len;
      }

      if (edge.surface && !['paved_smooth', 'paved'].includes(edge.surface)) {
        poorSurfaceKm += len;
      }
    }

    if (totalKm <= 0) {
      return null;
    }

    const cyclewayRatio = Math.min(1, cyclewayKm / totalKm);
    const quietRoadRatio = Math.min(1, quietRoadKm / totalKm);
    const residentialRatio = Math.min(1, residentialKm / totalKm);
    const arterialRatio = Math.min(1, arterialKm / totalKm);
    const highSpeedCarRoadRatio = Math.min(1, highSpeedCarKm / totalKm);
    const lowVisibilityRatio = Math.min(1, lowVisibilityKm / totalKm);
    const tunnelRatio = Math.min(1, tunnelKm / totalKm);
    const poorSurfaceRatio = Math.min(1, poorSurfaceKm / totalKm);

    // Weighted comfort score: dedicated cycleway (1.0), quiet road (0.65), residential backstreet (0.30)
    const bikeFriendlyRatio = Math.min(
      1,
      cyclewayRatio * 1.0 + quietRoadRatio * 0.65 + residentialRatio * 0.3,
    );

    return {
      cyclewayRatio,
      quietRoadRatio,
      residentialRatio,
      bikeFriendlyRatio,
      arterialRatio,
      highSpeedCarRoadRatio,
      lowVisibilityRatio,
      tunnelRatio,
      poorSurfaceRatio,
      stepsCount,
    };
  }
}
