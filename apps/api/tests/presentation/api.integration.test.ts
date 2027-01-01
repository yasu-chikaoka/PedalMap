import { describe, expect, it, vi } from 'vitest';
import { CheckSystemHealthUseCase } from '../../src/application/usecases/checkSystemHealthUseCase.js';
import { ComputeElevationProfileUseCase } from '../../src/application/usecases/computeElevationProfileUseCase.js';
import { GenerateRouteUseCase } from '../../src/application/usecases/generateRouteUseCase.js';
import { RecommendSpotsAlongRouteUseCase } from '../../src/application/usecases/recommendSpotsAlongRouteUseCase.js';
import { IElevationTileSourcePort } from '../../src/domain/elevation/elevationPorts.js';
import { IRoutingEnginePort } from '../../src/domain/routing/routingEnginePort.js';
import { Coordinate } from '../../src/domain/shared/coordinate.js';
import { EncodedPolyline } from '../../src/domain/shared/polyline.js';
import { InMemoryCacheAdapter } from '../../src/infrastructure/cache/inMemoryCacheAdapter.js';
import { MockSpotSearchAdapter } from '../../src/infrastructure/spots/mockSpotSearchAdapter.js';
import { createApp } from '../../src/presentation/http/app.js';

function createTestApp(valhallaHealthy = true) {
  const start = Coordinate.create(35.170915, 136.881537);
  const end = Coordinate.create(35.181446, 136.906398);
  const poly6 = EncodedPolyline.encode(
    [start, Coordinate.create(35.176, 136.894), end],
    6,
  );

  const routingEngine: IRoutingEnginePort = {
    computeRoute: vi.fn(async () => [
      { distanceMeters: 15_000, durationSeconds: 2400, polyline: poly6 },
    ]),
    sampleHeights: vi.fn(async (coords) => coords.map((_, i) => 10 + i * 25)),
    checkHealth: vi.fn(async () => valhallaHealthy),
  };

  const tileSource: IElevationTileSourcePort = {
    fetchTile: vi.fn(async () => ({
      source: 'gsi_dem5a' as const,
      values: new Array<number>(256 * 256).fill(35),
    })),
  };

  const cache = new InMemoryCacheAdapter();
  const spotAdapter = new MockSpotSearchAdapter();

  return createApp({
    corsOrigin: 'http://localhost:3000',
    generateRouteUseCase: new GenerateRouteUseCase(routingEngine),
    computeElevationUseCase: new ComputeElevationProfileUseCase(
      tileSource,
      cache,
      routingEngine,
      3600,
    ),
    recommendSpotsUseCase: new RecommendSpotsAlongRouteUseCase(
      spotAdapter,
      cache,
      3600,
    ),
    checkHealthUseCase: new CheckSystemHealthUseCase(
      routingEngine,
      cache,
      spotAdapter,
    ),
  });
}

describe('HTTP Presentation Integration Tests', () => {
  it('GET /api/v1/health reports system status and mock spot provider', async () => {
    const app = createTestApp();
    const res = await app.request('/api/v1/health');
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.status).toBe('ok');
    expect(body.valhalla).toBe('ok');
    expect(body.redis).toBe('in_memory');
    expect(body.spot_provider).toBe('mock');
  });

  it('POST /api/v1/routes -> elevation -> spots full workflow succeeds', async () => {
    const app = createTestApp();

    // 1. Generate route
    const routeRes = await app.request('/api/v1/routes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        start: { lat: 35.170915, lon: 136.881537 },
        end: { lat: 35.181446, lon: 136.906398 },
        preferences: {
          target_distance_km: 15,
          bike_type: 'road',
          hill_preference: 'balanced',
        },
      }),
    });
    expect(routeRes.status).toBe(200);
    const routeJson = await routeRes.json();
    expect(routeJson.route_id).toMatch(/^rt_/);
    expect(routeJson.summary.total_distance_m).toBe(15_000);
    expect(routeJson.geometry).toBeTruthy();

    // 2. Refine elevation profile
    const elevRes = await app.request('/api/v1/elevation/profile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ geometry: routeJson.geometry }),
    });
    expect(elevRes.status).toBe(200);
    const elevJson = await elevRes.json();
    expect(elevJson.source).toBe('gsi_dem5a');
    expect(elevJson.profile.length).toBeGreaterThan(0);

    // 3. Recommend spots along route (mock mode)
    const spotsRes = await app.request('/api/v1/spots/along-route', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        geometry: routeJson.geometry,
        categories: ['cafe', 'restaurant'],
        max_results: 5,
      }),
    });
    expect(spotsRes.status).toBe(200);
    const spotsJson = await spotsRes.json();
    expect(spotsJson.provider).toBe('mock');
    expect(spotsJson.stops.length).toBeGreaterThan(0);
  });

  it('returns 400 VALIDATION_ERROR for invalid coordinates', async () => {
    const app = createTestApp();
    const res = await app.request('/api/v1/routes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        start: { lat: 999, lon: 136.88 },
        end: { lat: 35.18, lon: 136.9 },
      }),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe('VALIDATION_ERROR');
  });

  it('GET /api/v1/health returns 503 when Valhalla is unreachable and attaches X-Request-Id', async () => {
    const app = createTestApp(false);
    const res = await app.request('/api/v1/health');
    expect(res.status).toBe(503);
    expect(res.headers.get('X-Request-Id')).toBeTruthy();

    const body = await res.json();
    expect(body.status).toBe('degraded');
    expect(body.valhalla).toBe('unreachable');
  });

  it('rejects oversized request bodies with 413 PAYLOAD_TOO_LARGE', async () => {
    const app = createTestApp();
    const oversizedPayload = JSON.stringify({
      geometry: 'a'.repeat(1_100_000),
    });
    const res = await app.request('/api/v1/elevation/profile', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': String(Buffer.byteLength(oversizedPayload)),
      },
      body: oversizedPayload,
    });
    expect(res.status).toBe(413);
    const body = await res.json();
    expect(body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('sets CORS Access-Control-Allow-Origin only for allowed origins', async () => {
    const app = createTestApp();

    const allowed = await app.request('/api/v1/health', {
      headers: { Origin: 'http://localhost:3000' },
    });
    expect(allowed.headers.get('Access-Control-Allow-Origin')).toBe(
      'http://localhost:3000',
    );

    const disallowed = await app.request('/api/v1/health', {
      headers: { Origin: 'https://evil.example' },
    });
    expect(disallowed.headers.get('Access-Control-Allow-Origin')).toBeNull();

    const noOrigin = await app.request('/api/v1/health');
    expect(noOrigin.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });
});
