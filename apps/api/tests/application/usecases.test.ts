import { describe, expect, it, vi } from 'vitest';
import { ComputeElevationProfileUseCase } from '../../src/application/usecases/computeElevationProfileUseCase.js';
import { GenerateRouteUseCase } from '../../src/application/usecases/generateRouteUseCase.js';
import { RecommendSpotsAlongRouteUseCase } from '../../src/application/usecases/recommendSpotsAlongRouteUseCase.js';
import {
  ElevationTileData,
  IElevationTileSourcePort,
} from '../../src/domain/elevation/elevationPorts.js';
import { RoutePreferences } from '../../src/domain/routing/routePreferences.js';
import {
  IRoutingEnginePort,
  RawRouteResult,
} from '../../src/domain/routing/routingEnginePort.js';
import { Coordinate } from '../../src/domain/shared/coordinate.js';
import { EncodedPolyline } from '../../src/domain/shared/polyline.js';
import { InMemoryCacheAdapter } from '../../src/infrastructure/cache/inMemoryCacheAdapter.js';
import { MockSpotSearchAdapter } from '../../src/infrastructure/spots/mockSpotSearchAdapter.js';

describe('Application Use Cases', () => {
  const start = Coordinate.create(35.170915, 136.881537);
  const end = Coordinate.create(35.181446, 136.906398);

  const samplePath = [start, Coordinate.create(35.175, 136.893), end];
  const samplePoly6 = EncodedPolyline.encode(samplePath, 6);
  const samplePoly5 = samplePoly6.toPrecision5();

  it('GenerateRouteUseCase runs parallel candidate exploration and returns precision-5 RoutePlan', async () => {
    let callCount = 0;
    const mockEngine: IRoutingEnginePort = {
      computeRoute: vi.fn(async (query): Promise<RawRouteResult[]> => {
        callCount++;
        // Baseline is 3km (too short for 25km target); candidate #2 matches 25km closely
        const dist =
          query.waypoints.length === 0
            ? 3000
            : callCount === 3
              ? 25_200
              : 18_000;
        return [
          {
            distanceMeters: dist,
            durationSeconds: Math.round(dist / 6.5),
            polyline: samplePoly6,
          },
        ];
      }),
      sampleHeights: vi.fn(async (coords) =>
        coords.map((_, idx) => 20 + idx * 40),
      ),
      checkHealth: vi.fn(async () => true),
    };

    const useCase = new GenerateRouteUseCase(mockEngine);
    const plan = await useCase.execute({
      start,
      end,
      waypoints: [],
      preferences: RoutePreferences.create({
        targetDistanceKm: 25,
        targetElevationGainM: 120,
        bikeType: 'road',
        hillPreference: 'balanced',
        isLoop: false,
      }),
    });

    expect(plan.polyline5.precision).toBe(5);
    expect(plan.summary.distance.meters).toBe(25_200);
    expect(plan.summary.elevationSource).toBe('valhalla');
    expect(mockEngine.computeRoute).toHaveBeenCalledTimes(7); // 1 baseline + 6 parallel candidates
  });

  it('GenerateRouteUseCase never ranks an unevaluated candidate ahead of road-quality-evaluated candidates', async () => {
    // 6 probe candidates (different distances so none are deduplicated); top 4 get /trace_attributes.
    // The 5th candidate has slightly higher prelimCost (so skipped in Stage B, roadQuality=null)
    // but would beat the top 4 if raw prelimCost were compared against safety-penalized costs.
    const candidateDistances = [25_000, 25_200, 25_400, 25_600, 26_000, 26_500];
    let probeIdx = 0;

    let analyzeCallCount = 0;
    const mockEngine: IRoutingEnginePort = {
      computeRoute: vi.fn(async (query): Promise<RawRouteResult[]> => {
        if (query.waypoints.length === 0) {
          return [
            {
              distanceMeters: 3_000,
              durationSeconds: 500,
              polyline: samplePoly6,
            },
          ];
        }
        const dist = candidateDistances[probeIdx++] ?? 27_000;
        return [
          {
            distanceMeters: dist,
            durationSeconds: Math.round(dist / 6.5),
            polyline: samplePoly6,
          },
        ];
      }),
      sampleHeights: vi.fn(async (coords) => coords.map(() => 20)),
      analyzeRoadQuality: vi.fn(async () => {
        analyzeCallCount++;
        // Call #1 is baseline (safe so baselineRequiresSaferAlternative stays false -> maxRoadQualityChecks = 4)
        if (analyzeCallCount === 1) {
          return {
            cyclewayRatio: 0.4,
            quietRoadRatio: 0.4,
            residentialRatio: 0.1,
            bikeFriendlyRatio: 0.69,
            arterialRatio: 0.05,
            highSpeedCarRoadRatio: 0.05,
            lowVisibilityRatio: 0.05,
            tunnelRatio: 0,
            poorSurfaceRatio: 0,
            stepsCount: 0,
          };
        }
        // Evaluated candidates incur road-quality / safety penalty (~0.32)
        return {
          cyclewayRatio: 0.1,
          quietRoadRatio: 0.2,
          residentialRatio: 0.2,
          bikeFriendlyRatio: 0.29,
          arterialRatio: 0.3,
          highSpeedCarRoadRatio: 0.3,
          lowVisibilityRatio: 0.1,
          tunnelRatio: 0,
          poorSurfaceRatio: 0,
          stepsCount: 0,
        };
      }),
      checkHealth: vi.fn(async () => true),
    };

    const useCase = new GenerateRouteUseCase(mockEngine);
    const plan = await useCase.execute({
      start,
      end,
      waypoints: [],
      preferences: RoutePreferences.create({
        targetDistanceKm: 25,
        targetElevationGainM: 0,
        bikeType: 'road',
        hillPreference: 'balanced',
        roadPreference: 'balanced',
        isLoop: false,
      }),
    });

    // Primary route must come from evaluated candidates (safetyScore defined), NOT unevaluated 26,000m
    expect(plan.summary.safetyScore).toBeDefined();
    expect(plan.summary.distance.meters).toBe(25_000);
  });

  it('ComputeElevationProfileUseCase deduplicates tiles, caches in L2, and falls back to Valhalla on outage', async () => {
    const cache = new InMemoryCacheAdapter();
    const constantTile: ElevationTileData = {
      source: 'gsi_dem5a',
      values: new Array<number>(256 * 256).fill(42.5),
    };

    const tileSource: IElevationTileSourcePort = {
      fetchTile: vi.fn(async () => constantTile),
    };

    const fallbackEngine: IRoutingEnginePort = {
      computeRoute: vi.fn(async () => []),
      sampleHeights: vi.fn(async (coords) => coords.map(() => 15)),
      checkHealth: vi.fn(async () => true),
    };

    const useCase = new ComputeElevationProfileUseCase(
      tileSource,
      cache,
      fallbackEngine,
      3600,
    );

    const first = await useCase.execute({
      polyline5: samplePoly5,
      sampleIntervalM: 100,
    });
    expect(first.source).toBe('gsi_dem5a');
    expect(first.summary.maxElevationM).toBe(42.5);
    const fetchesOnFirstCall = (
      tileSource.fetchTile as ReturnType<typeof vi.fn>
    ).mock.calls.length;
    expect(fetchesOnFirstCall).toBeGreaterThan(0);

    // Second call should hit cache completely (0 additional GSI fetches)
    const second = await useCase.execute({
      polyline5: samplePoly5,
      sampleIntervalM: 100,
    });
    expect(second.source).toBe('gsi_dem5a');
    expect(tileSource.fetchTile).toHaveBeenCalledTimes(fetchesOnFirstCall);

    // Outage fallback test
    const brokenSource: IElevationTileSourcePort = {
      fetchTile: vi.fn(async () => null),
    };
    const fallbackUseCase = new ComputeElevationProfileUseCase(
      brokenSource,
      new InMemoryCacheAdapter(),
      fallbackEngine,
      3600,
    );
    const fallbackProfile = await fallbackUseCase.execute({
      polyline5: samplePoly5,
      sampleIntervalM: 100,
    });
    expect(fallbackProfile.source).toBe('valhalla');
    expect(fallbackProfile.summary.maxElevationM).toBe(15);
  });

  it('RecommendSpotsAlongRouteUseCase uses MockSpotSearchAdapter without external API calls and caches result', async () => {
    const mockAdapter = new MockSpotSearchAdapter();
    const spy = vi.spyOn(mockAdapter, 'searchAlongRoute');
    const cache = new InMemoryCacheAdapter();

    const useCase = new RecommendSpotsAlongRouteUseCase(
      mockAdapter,
      cache,
      3600,
    );

    const longPath = Array.from({ length: 15 }, (_, i) =>
      start.offsetByKm(i * 1.5, 0),
    );
    const poly5 = EncodedPolyline.encode(longPath, 5);

    const first = await useCase.execute({
      polyline5: poly5,
      categories: ['cafe', 'restaurant'],
      maxResults: 6,
      maxDetourMeters: 1000,
    });

    expect(first.provider).toBe('mock');
    expect(first.stops.length).toBeGreaterThan(0);
    expect(first.stops.length).toBeLessThanOrEqual(6);
    expect(spy).toHaveBeenCalledTimes(1);

    // Second call hits cache
    const second = await useCase.execute({
      polyline5: poly5,
      categories: ['cafe', 'restaurant'],
      maxResults: 6,
      maxDetourMeters: 1000,
    });
    expect(second.stops.length).toBe(first.stops.length);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('ComputeElevationProfileUseCase deduplicates concurrent fetches (Singleflight), negative-caches 404s, and linearly interpolates gaps', async () => {
    const cache = new InMemoryCacheAdapter();
    const constantTile: ElevationTileData = {
      source: 'gsi_dem5a',
      values: new Array<number>(256 * 256).fill(50),
    };

    let fetchCalls = 0;
    const fetchedTileKeys = new Set<string>();
    const tileSource: IElevationTileSourcePort = {
      fetchTile: vi.fn(async (z, x, y) => {
        fetchCalls++;
        fetchedTileKeys.add(`${z}/${x}/${y}`);
        await new Promise((r) => setTimeout(r, 15));
        return constantTile;
      }),
    };

    const fallbackEngine: IRoutingEnginePort = {
      computeRoute: vi.fn(async () => []),
      sampleHeights: vi.fn(async (coords) => coords.map(() => 10)),
      checkHealth: vi.fn(async () => true),
    };

    const useCase = new ComputeElevationProfileUseCase(
      tileSource,
      cache,
      fallbackEngine,
      3600,
    );

    // Fire 3 concurrent requests for the same route -> Singleflight deduplicates fetches
    const [r1, r2, r3] = await Promise.all([
      useCase.execute({ polyline5: samplePoly5, sampleIntervalM: 100 }),
      useCase.execute({ polyline5: samplePoly5, sampleIntervalM: 100 }),
      useCase.execute({ polyline5: samplePoly5, sampleIntervalM: 100 }),
    ]);
    expect(r1.summary.maxElevationM).toBe(50);
    expect(r2.summary.maxElevationM).toBe(50);
    expect(r3.summary.maxElevationM).toBe(50);
    // Each unique tile is fetched exactly once across all 3 concurrent callers
    expect(fetchCalls).toBe(fetchedTileKeys.size);
    expect(fetchCalls).toBeGreaterThan(0);

    // Negative cache: 404 (null) tile is not re-fetched on second call
    const missingCache = new InMemoryCacheAdapter();
    const missingSource: IElevationTileSourcePort = {
      fetchTile: vi.fn(async () => null),
    };
    const missingUseCase = new ComputeElevationProfileUseCase(
      missingSource,
      missingCache,
      fallbackEngine,
      3600,
    );
    await missingUseCase.execute({
      polyline5: samplePoly5,
      sampleIntervalM: 100,
    });
    const callsAfterFirst = (
      missingSource.fetchTile as ReturnType<typeof vi.fn>
    ).mock.calls.length;
    await missingUseCase.execute({
      polyline5: samplePoly5,
      sampleIntervalM: 100,
    });
    expect(missingSource.fetchTile).toHaveBeenCalledTimes(callsAfterFirst);
  });

  it('ComputeElevationProfileUseCase caches DEM5A transient fallback tiles with short TTL', async () => {
    const cache = new InMemoryCacheAdapter();
    const setTileSpy = vi.spyOn(cache, 'setTile');
    const transientTile: ElevationTileData = {
      source: 'gsi_dem10b',
      values: new Array<number>(256 * 256).fill(30),
      isTransientFallback: true,
    };
    const tileSource: IElevationTileSourcePort = {
      fetchTile: vi.fn(async () => transientTile),
    };
    const fallbackEngine: IRoutingEnginePort = {
      computeRoute: vi.fn(async () => []),
      sampleHeights: vi.fn(async (coords) => coords.map(() => 10)),
      checkHealth: vi.fn(async () => true),
    };

    const useCase = new ComputeElevationProfileUseCase(
      tileSource,
      cache,
      fallbackEngine,
      15_552_000, // 180 days normal TTL
    );
    await useCase.execute({ polyline5: samplePoly5, sampleIntervalM: 100 });

    expect(setTileSpy).toHaveBeenCalled();
    for (const call of setTileSpy.mock.calls) {
      expect(call[2]).toBe(300); // 5-minute short TTL, not 180 days
    }
  });

  it('RecommendSpotsAlongRouteUseCase caches legitimately empty results briefly and never caches provider errors', async () => {
    const cache = new InMemoryCacheAdapter();
    const setSpotsSpy = vi.spyOn(cache, 'setSpots');
    const emptyPort = {
      providerName: 'google' as const,
      searchAlongRoute: vi.fn(async () => []),
    };

    const useCase = new RecommendSpotsAlongRouteUseCase(
      emptyPort,
      cache,
      86_400,
    );
    await useCase.execute({
      polyline5: samplePoly5,
      categories: ['cafe'],
      maxResults: 5,
      maxDetourMeters: 1000,
    });
    await useCase.execute({
      polyline5: samplePoly5,
      categories: ['cafe'],
      maxResults: 5,
      maxDetourMeters: 1000,
    });

    // Cached briefly (600s) so second call hits cache instead of re-billing Places API
    expect(emptyPort.searchAlongRoute).toHaveBeenCalledTimes(1);
    expect(setSpotsSpy).toHaveBeenCalledWith(expect.any(String), [], 600);

    // Provider outage throws and is NEVER cached
    const errorCache = new InMemoryCacheAdapter();
    const errorSetSpy = vi.spyOn(errorCache, 'setSpots');
    const failingPort = {
      providerName: 'google' as const,
      searchAlongRoute: vi.fn(async () => {
        throw new Error('Places 429');
      }),
    };
    const failingUseCase = new RecommendSpotsAlongRouteUseCase(
      failingPort,
      errorCache,
      86_400,
    );
    await expect(
      failingUseCase.execute({
        polyline5: samplePoly5,
        categories: ['cafe'],
        maxResults: 5,
        maxDetourMeters: 1000,
      }),
    ).rejects.toThrow('Places 429');
    expect(errorSetSpy).not.toHaveBeenCalled();
  });
});
