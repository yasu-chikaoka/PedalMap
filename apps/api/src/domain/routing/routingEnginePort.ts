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
  /** Quiet residential / service / unclassified + cycleway ratio (0..1) */
  readonly bikeFriendlyRatio: number;
  /** Busy primary / trunk / motorway ratio (0..1) */
  readonly arterialRatio: number;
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
