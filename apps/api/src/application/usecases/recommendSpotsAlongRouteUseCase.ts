import { createHash } from 'node:crypto';
import { EncodedPolyline } from '../../domain/shared/polyline.js';
import { Spot, SpotCategory } from '../../domain/spot/spot.js';
import {
  ISpotCachePort,
  ISpotSearchPort,
} from '../../domain/spot/spotPorts.js';
import { SpotRecommendationPolicy } from '../../domain/spot/spotRecommendationPolicy.js';

export interface RecommendSpotsCommand {
  readonly polyline5: EncodedPolyline;
  readonly categories: readonly SpotCategory[];
  readonly maxResults: number;
  readonly maxDetourMeters: number;
}

export interface RecommendSpotsResult {
  readonly provider: 'mock' | 'google';
  readonly stops: readonly Spot[];
}

export class RecommendSpotsAlongRouteUseCase {
  constructor(
    private readonly spotSearchPort: ISpotSearchPort,
    private readonly spotCachePort: ISpotCachePort,
    private readonly cacheTtlSeconds: number,
    private readonly policy = new SpotRecommendationPolicy(),
  ) {}

  async execute(
    command: RecommendSpotsCommand,
    signal?: AbortSignal,
  ): Promise<RecommendSpotsResult> {
    const simplified = command.polyline5.simplify(250);
    const cacheKey = this.buildCacheKey(
      simplified.value,
      command.categories,
      command.maxResults,
      command.maxDetourMeters,
    );

    const cached = await this.spotCachePort
      .getSpots(cacheKey)
      .catch(() => null);
    if (cached) {
      return {
        provider: this.spotSearchPort.providerName,
        stops: cached,
      };
    }

    const candidates = await this.spotSearchPort.searchAlongRoute(
      {
        polyline5: simplified,
        categories: command.categories,
        maxResults: Math.min(20, command.maxResults * 2),
      },
      signal,
    );

    const routePath = command.polyline5.decode();
    const recommended = this.policy.selectBestSpots(routePath, candidates, {
      maxResults: command.maxResults,
      maxDetourMeters: command.maxDetourMeters,
    });

    await this.spotCachePort
      .setSpots(cacheKey, recommended, this.cacheTtlSeconds)
      .catch(() => undefined);

    return {
      provider: this.spotSearchPort.providerName,
      stops: recommended,
    };
  }

  private buildCacheKey(
    simplifiedPolyline: string,
    categories: readonly SpotCategory[],
    maxResults: number,
    maxDetourMeters: number,
  ): string {
    const sortedCategories = [...categories].sort().join(',');
    const hash = createHash('sha256')
      .update(
        `${this.spotSearchPort.providerName}|${simplifiedPolyline}|${sortedCategories}|${maxResults}|${maxDetourMeters}`,
      )
      .digest('hex')
      .slice(0, 24);
    return `pedalmap:spots:v2:${hash}`;
  }
}
