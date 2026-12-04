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
    expect(mockEngine.computeRoute).toHaveBeenCalledTimes(6); // 1 baseline + 5 parallel candidates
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
});
