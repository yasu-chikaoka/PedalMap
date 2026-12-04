import { EncodedPolyline } from '../shared/polyline.js';
import { Spot, SpotCandidate, SpotCategory } from './spot.js';

export interface SpotSearchQuery {
  readonly polyline5: EncodedPolyline;
  readonly categories: readonly SpotCategory[];
  readonly maxResults: number;
}

export interface ISpotSearchPort {
  readonly providerName: 'mock' | 'google';
  searchAlongRoute(
    query: SpotSearchQuery,
    signal?: AbortSignal,
  ): Promise<SpotCandidate[]>;
}

export interface ISpotCachePort {
  getSpots(cacheKey: string): Promise<Spot[] | null>;
  setSpots(
    cacheKey: string,
    spots: readonly Spot[],
    ttlSeconds: number,
  ): Promise<void>;
}
