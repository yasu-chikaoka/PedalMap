import { Coordinate } from '../shared/coordinate.js';

export type SpotCategory =
  'cafe' | 'restaurant' | 'convenience_store' | 'scenic';

export interface SpotCandidate {
  readonly id: string;
  readonly name: string;
  readonly category: SpotCategory;
  readonly rating: number;
  readonly userRatingCount: number;
  readonly location: Coordinate;
  readonly openNow: boolean | null;
  readonly googleMapsUri?: string;
}

export interface Spot extends SpotCandidate {
  readonly distanceFromStartM: number;
  readonly detourDistanceM: number;
}
