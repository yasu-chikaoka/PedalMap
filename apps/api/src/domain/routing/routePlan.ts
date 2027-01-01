import { Distance } from '../shared/distance.js';
import { EncodedPolyline } from '../shared/polyline.js';
import {
  ElevationSample,
  ElevationSource,
  ElevationSummary,
} from '../elevation/elevationProfile.js';

export interface RoadBreakdown {
  readonly dedicatedCyclewayPct: number;
  readonly quietRoadPct: number;
  readonly arterialRoadPct: number;
  readonly stepsCount: number;
}

export interface RouteSummary {
  readonly distance: Distance;
  readonly estimatedMovingTimeSeconds: number;
  readonly elevation: ElevationSummary;
  readonly elevationSource: ElevationSource;
  readonly cyclewayRatioPct?: number;
  readonly safetyScore?: number;
  readonly roadBreakdown?: RoadBreakdown;
}

export interface AlternativeRoute {
  readonly summary: RouteSummary;
  readonly polyline5: EncodedPolyline;
}

export class RoutePlan {
  constructor(
    public readonly id: string,
    public readonly summary: RouteSummary,
    public readonly polyline5: EncodedPolyline,
    public readonly elevationProfile: readonly ElevationSample[],
    public readonly alternatives: readonly AlternativeRoute[] = [],
  ) {}
}
