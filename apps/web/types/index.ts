import type {
  AlternativeRouteDto,
  BikeTypeDto,
  ElevationPointDto,
  ElevationProfileResponse,
  ElevationSourceDto,
  GenerateRouteResponse,
  HillPreferenceDto,
  RoadPreferenceDto,
  RouteSummaryDto,
  SpotCategoryDto,
  SpotsAlongRouteResponse,
  StopDto,
} from '@pedalmap/shared';

export type BikeType = BikeTypeDto;
export type HillPreference = HillPreferenceDto;
export type HillMode = HillPreference | 'custom';
export type RoadPreference = RoadPreferenceDto;
export type SpotCategory = SpotCategoryDto;
export type ElevationSource = ElevationSourceDto;
export type ElevationPoint = ElevationPointDto;
export type RouteSummary = RouteSummaryDto;
export type AlternativeRoute = AlternativeRouteDto;
export type Stop = StopDto;
export type RouteResponse = GenerateRouteResponse;
export type ElevationProfileData = ElevationProfileResponse;
export type SpotsResponse = SpotsAlongRouteResponse;

export interface Waypoint {
  id: string;
  name: string;
  location: { lat: number; lng: number };
  /** False when newly added via "+" before user selects a place or edits coordinates */
  isConfirmed?: boolean;
}

export interface Location {
  lat: number;
  lng: number;
  name?: string;
}

export interface RouteViewModel {
  routeId: string;
  summary: RouteSummary;
  geometry: string;
  elevationProfile: ElevationPoint[];
  alternatives: AlternativeRoute[];
  /** Snapshot of target cycleway ratio at search time */
  requestedTargetCyclewayRatio: number;
  stops: Stop[];
  spotProvider: 'mock' | 'google' | null;
}
