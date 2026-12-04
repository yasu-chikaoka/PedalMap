import { Coordinate } from '../shared/coordinate.js';
import { EncodedPolyline } from '../shared/polyline.js';
import { BikeType, HillPreference } from './routePreferences.js';

export interface RoutingQuery {
  readonly start: Coordinate;
  readonly end: Coordinate;
  readonly waypoints: readonly Coordinate[];
  readonly bikeType: BikeType;
  readonly hillPreference: HillPreference;
  readonly alternates?: number;
}

export interface RawRouteResult {
  readonly distanceMeters: number;
  readonly durationSeconds: number;
  readonly polyline: EncodedPolyline;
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
  checkHealth(signal?: AbortSignal): Promise<boolean>;
}
