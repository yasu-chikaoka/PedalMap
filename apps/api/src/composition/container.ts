import { CheckSystemHealthUseCase } from '../application/usecases/checkSystemHealthUseCase.js';
import { ComputeElevationProfileUseCase } from '../application/usecases/computeElevationProfileUseCase.js';
import { GenerateRouteUseCase } from '../application/usecases/generateRouteUseCase.js';
import { RecommendSpotsAlongRouteUseCase } from '../application/usecases/recommendSpotsAlongRouteUseCase.js';
import { ISpotSearchPort } from '../domain/spot/spotPorts.js';
import { InMemoryCacheAdapter } from '../infrastructure/cache/inMemoryCacheAdapter.js';
import { RedisCacheAdapter } from '../infrastructure/cache/redisCacheAdapter.js';
import { AppEnv } from '../infrastructure/config/env.js';
import { GsiElevationTileAdapter } from '../infrastructure/elevation/gsiElevationTileAdapter.js';
import { ValhallaRoutingAdapter } from '../infrastructure/routing/valhallaRoutingAdapter.js';
import { GooglePlacesNewAdapter } from '../infrastructure/spots/googlePlacesNewAdapter.js';
import { MockSpotSearchAdapter } from '../infrastructure/spots/mockSpotSearchAdapter.js';
import { AppDependencies } from '../presentation/http/app.js';

export interface AppContainer {
  readonly deps: AppDependencies;
  readonly shutdown: () => Promise<void>;
}

/**
 * Composition Root: sole location where concrete Infrastructure adapters
 * are wired to Domain ports and Application use cases.
 */
export function buildContainer(env: AppEnv): AppContainer {
  const routingAdapter = new ValhallaRoutingAdapter(
    env.VALHALLA_URL,
    env.VALHALLA_TIMEOUT_MS,
  );

  const gsiAdapter = new GsiElevationTileAdapter(
    env.GSI_BASE_URL,
    env.GSI_TIMEOUT_MS,
  );

  const redisCache = env.REDIS_URL
    ? new RedisCacheAdapter(env.REDIS_URL)
    : null;
  const cacheAdapter = redisCache ?? new InMemoryCacheAdapter();

  let spotSearchAdapter: ISpotSearchPort;
  if (env.SPOT_PROVIDER_MODE === 'google' && env.GOOGLE_PLACES_API_KEY) {
    spotSearchAdapter = new GooglePlacesNewAdapter(env.GOOGLE_PLACES_API_KEY);
  } else {
    if (env.SPOT_PROVIDER_MODE === 'google' && !env.GOOGLE_PLACES_API_KEY) {
      console.warn(
        '[PedalMap] SPOT_PROVIDER_MODE=google requested without GOOGLE_PLACES_API_KEY; falling back to MockSpotSearchAdapter.',
      );
    }
    spotSearchAdapter = new MockSpotSearchAdapter();
  }

  const generateRouteUseCase = new GenerateRouteUseCase(routingAdapter);
  const computeElevationUseCase = new ComputeElevationProfileUseCase(
    gsiAdapter,
    cacheAdapter,
    routingAdapter,
    env.ELEVATION_TILE_CACHE_TTL_SECONDS,
  );
  const recommendSpotsUseCase = new RecommendSpotsAlongRouteUseCase(
    spotSearchAdapter,
    cacheAdapter,
    env.SPOT_CACHE_TTL_SECONDS,
  );
  const checkHealthUseCase = new CheckSystemHealthUseCase(
    routingAdapter,
    cacheAdapter,
    spotSearchAdapter,
  );

  return {
    deps: {
      corsOrigin: env.CORS_ORIGIN,
      logLevel: env.LOG_LEVEL,
      generateRouteUseCase,
      computeElevationUseCase,
      recommendSpotsUseCase,
      checkHealthUseCase,
    },
    shutdown: async () => {
      if (redisCache) {
        await redisCache.close();
      }
    },
  };
}
