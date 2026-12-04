import { Coordinate } from '../shared/coordinate.js';
import { EncodedPolyline } from '../shared/polyline.js';
import {
  BikeType,
  HillPreference,
  RoadPreference,
} from './routePreferences.js';

export interface RoutingQuery {
  readonly start: Coordinate;
  readonly end: Coordinate;
  readonly waypoints: readonly Coordinate[];
  readonly bikeType: BikeType;
  readonly hillPreference: HillPreference;
  readonly roadPreference?: RoadPreference;
  readonly targetCyclewayRatioPct?: number;
  readonly alternates?: number;
}

export interface RawRouteResult {
  readonly distanceMeters: number;
  readonly durationSeconds: number;
  readonly polyline: EncodedPolyline;
}

export interface RoadQualityMetrics {
  /** Dedicated cycleway / path / bike lane / bicycle network ratio (0..1) */
  readonly cyclewayRatio: number;
  /** Quiet non-arterial roads: unclassified / living_street / service (0..1) */
  readonly quietRoadRatio: number;
  /** Residential backstreets ratio (0..1) */
  readonly residentialRatio: number;
  /** Strict weighted comfort score (0..1): cycleway*1.0 + quiet*0.65 + residential*0.30 */
  readonly bikeFriendlyRatio: number;
  /** Busy primary / trunk / motorway ratio (0..1) */
  readonly arterialRatio: number;
  /** High-speed (>=50km/h without shoulder/bike lane), multi-lane (>=3), or ramp car road ratio (0..1) */
  readonly highSpeedCarRoadRatio?: number;
  /** Low-visibility ratio: tunnels, narrow alleys, high-density blind residential streets (0..1) */
  readonly lowVisibilityRatio?: number;
  /** Tunnel ratio (0..1) */
  readonly tunnelRatio?: number;
  /** Unpaved / rough surface ratio (0..1) */
  readonly poorSurfaceRatio?: number;
  /** Number of staircase / steps segments along the route */
  readonly stepsCount: number;
}

export interface IRoutingEnginePort {
  computeRoute(
    query: RoutingQuery,
    signal?: AbortSignal,
  ): Promise<RawRouteResult[]>;
  sampleHeights(
    coords: readonly Coordinate[],
    signal?: AbortSignal,
  ): Promise<Array<number | null>>;
  analyzeRoadQuality?(
    polyline: EncodedPolyline,
    signal?: AbortSignal,
  ): Promise<RoadQualityMetrics | null>;
  checkHealth(signal?: AbortSignal): Promise<boolean>;
}
