import { Coordinate } from '../../domain/shared/coordinate.js';
import { ExternalServiceError } from '../../domain/shared/errors.js';
import { SpotCandidate, SpotCategory } from '../../domain/spot/spot.js';
import {
  ISpotSearchPort,
  SpotSearchQuery,
} from '../../domain/spot/spotPorts.js';

interface GooglePlaceNew {
  id?: string;
  displayName?: { text?: string };
  location?: { latitude?: number; longitude?: number };
  rating?: number;
  userRatingCount?: number;
  googleMapsUri?: string;
  currentOpeningHours?: { openNow?: boolean };
}

interface GooglePlacesSearchTextResponse {
  places?: GooglePlaceNew[];
}

const CATEGORY_TEXT_QUERIES: Record<SpotCategory, string> = {
  cafe: 'カフェ コーヒー 休憩',
  restaurant: 'レストラン ランチ 食事',
  convenience_store: 'コンビニエンスストア',
  scenic: '道の駅 展望台 絶景スポット',
};

const FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.location',
  'places.rating',
  'places.userRatingCount',
  'places.googleMapsUri',
  'places.currentOpeningHours.openNow',
].join(',');

/**
 * Production adapter for Google Places API (New) using searchAlongRouteParameters.
 * Activated only when SPOT_PROVIDER_MODE=google and GOOGLE_PLACES_API_KEY is configured.
 */
export class GooglePlacesNewAdapter implements ISpotSearchPort {
  public readonly providerName = 'google' as const;

  constructor(
    private readonly apiKey: string,
    private readonly timeoutMs = 5000,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async searchAlongRoute(
    query: SpotSearchQuery,
    signal?: AbortSignal,
  ): Promise<SpotCandidate[]> {
    if (!this.apiKey) {
      return [];
    }

    const perCategoryLimit = Math.max(
      4,
      Math.ceil(query.maxResults / Math.max(1, query.categories.length)),
    );

    const results = await Promise.allSettled(
      query.categories.map((category) =>
        this.searchCategory(
          query.polyline5.value,
          category,
          perCategoryLimit,
          signal,
        ),
      ),
    );

    const candidates: SpotCandidate[] = [];
    let firstRejection: unknown = null;

    for (const settled of results) {
      if (settled.status === 'fulfilled') {
        candidates.push(...settled.value);
      } else if (firstRejection === null) {
        firstRejection = settled.reason;
      }
    }

    // Throw whenever all requests failed OR a partial failure leaves 0 candidates,
    // preventing incomplete empty results from being cached as genuinely empty.
    if (candidates.length === 0 && firstRejection !== null) {
      if (firstRejection instanceof ExternalServiceError) {
        throw firstRejection;
      }
      throw new ExternalServiceError(
        'GooglePlacesNew',
        firstRejection instanceof Error
          ? firstRejection.message
          : 'Category spot search failed',
      );
    }

    return candidates;
  }

  private async searchCategory(
    encodedPolyline5: string,
    category: SpotCategory,
    pageSize: number,
    signal?: AbortSignal,
  ): Promise<SpotCandidate[]> {
    const timeoutSignal = AbortSignal.timeout(this.timeoutMs);
    const mergedSignal = signal
      ? AbortSignal.any([signal, timeoutSignal])
      : timeoutSignal;

    const response = await this.fetchFn(
      'https://places.googleapis.com/v1/places:searchText',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': this.apiKey,
          'X-Goog-FieldMask': FIELD_MASK,
        },
        body: JSON.stringify({
          textQuery: CATEGORY_TEXT_QUERIES[category],
          languageCode: 'ja',
          maxResultCount: Math.min(20, pageSize),
          searchAlongRouteParameters: {
            polyline: {
              encodedPolyline: encodedPolyline5,
            },
          },
        }),
        signal: mergedSignal,
      },
    );

    if (!response.ok) {
      throw new ExternalServiceError(
        'GooglePlacesNew',
        `HTTP ${response.status}`,
      );
    }

    const data = (await response.json()) as GooglePlacesSearchTextResponse;
    if (!Array.isArray(data.places)) {
      return [];
    }

    const mapped: SpotCandidate[] = [];
    for (const place of data.places) {
      const lat = place.location?.latitude;
      const lon = place.location?.longitude;
      const name = place.displayName?.text;
      if (
        !place.id ||
        !name ||
        typeof lat !== 'number' ||
        typeof lon !== 'number'
      ) {
        continue;
      }

      const candidate: SpotCandidate = {
        id: place.id,
        name,
        category,
        rating: typeof place.rating === 'number' ? place.rating : 0,
        userRatingCount:
          typeof place.userRatingCount === 'number' ? place.userRatingCount : 0,
        location: Coordinate.create(lat, lon),
        openNow:
          typeof place.currentOpeningHours?.openNow === 'boolean'
            ? place.currentOpeningHours.openNow
            : null,
        ...(place.googleMapsUri ? { googleMapsUri: place.googleMapsUri } : {}),
      };
      mapped.push(candidate);
    }

    return mapped;
  }
}
