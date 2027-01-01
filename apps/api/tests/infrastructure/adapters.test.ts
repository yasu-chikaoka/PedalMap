import { describe, expect, it, vi } from 'vitest';
import { Coordinate } from '../../src/domain/shared/coordinate.js';
import { ExternalServiceError } from '../../src/domain/shared/errors.js';
import { EncodedPolyline } from '../../src/domain/shared/polyline.js';
import {
  decodeTileBinary,
  encodeTileBinary,
} from '../../src/infrastructure/cache/redisCacheAdapter.js';
import { GsiElevationTileAdapter } from '../../src/infrastructure/elevation/gsiElevationTileAdapter.js';
import { ValhallaRoutingAdapter } from '../../src/infrastructure/routing/valhallaRoutingAdapter.js';
import { GooglePlacesNewAdapter } from '../../src/infrastructure/spots/googlePlacesNewAdapter.js';

describe('Infrastructure Adapters', () => {
  const start = Coordinate.create(35.170915, 136.881537);
  const end = Coordinate.create(35.181446, 136.906398);

  it('ValhallaRoutingAdapter sends bicycle costing options and parses polyline6 response', async () => {
    const poly6 = EncodedPolyline.encode([start, end], 6).value;
    const mockFetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const sent = JSON.parse(String(init?.body));
      expect(sent.costing).toBe('bicycle');
      expect(sent.costing_options.bicycle.bicycle_type).toBe('Road');
      expect(sent.costing_options.bicycle.use_hills).toBe(1.0);
      expect(sent.costing_options.bicycle.use_roads).toBe(0.05);
      expect(sent.costing_options.bicycle.use_living_streets).toBe(0.65);
      expect(sent.costing_options.bicycle.maneuver_penalty).toBe(7);
      expect(sent.shape_format).toBe('polyline6');

      return new Response(
        JSON.stringify({
          trip: {
            summary: { length: 12.5, time: 1800 },
            legs: [{ shape: poly6, summary: { length: 12.5, time: 1800 } }],
          },
        }),
        { status: 200 },
      );
    });

    const adapter = new ValhallaRoutingAdapter(
      'http://valhalla.local:8002',
      5000,
      mockFetch as unknown as typeof fetch,
    );
    const results = await adapter.computeRoute({
      start,
      end,
      waypoints: [],
      bikeType: 'road',
      hillPreference: 'hilly',
      alternates: 1,
    });

    expect(results).toHaveLength(1);
    expect(results[0]!.distanceMeters).toBe(12_500);
    expect(results[0]!.durationSeconds).toBe(1800);
    expect(results[0]!.polyline.precision).toBe(6);
  });

  it('GsiElevationTileAdapter falls back from dem5a to dem10b on 404', async () => {
    const csvRow = ['12.5', 'e', '14.0'].join(',');
    const mockFetch = vi.fn(async (url: unknown) => {
      if (String(url).includes('/xyz/dem5a/')) {
        return new Response('Not Found', { status: 404 });
      }
      return new Response(csvRow, { status: 200 });
    });

    const adapter = new GsiElevationTileAdapter(
      'https://gsi.example.test',
      3000,
      mockFetch as unknown as typeof fetch,
    );
    const tile = await adapter.fetchTile(15, 28840, 12980);

    expect(tile).not.toBeNull();
    expect(tile!.source).toBe('gsi_dem10b');
    expect(tile!.isTransientFallback).toBeUndefined();
    expect(tile!.values[0]).toBe(12.5);
    expect(tile!.values[1]).toBeNull();
    expect(tile!.values[2]).toBe(14.0);

    // Transient 503 on DEM5A -> DEM10B fallback is flagged as isTransientFallback
    const transientFetch = vi.fn(async (url: unknown) => {
      if (String(url).includes('/xyz/dem5a/')) {
        return new Response('Service Unavailable', { status: 503 });
      }
      return new Response(csvRow, { status: 200 });
    });
    const transientAdapter = new GsiElevationTileAdapter(
      'https://gsi.example.test',
      3000,
      transientFetch as unknown as typeof fetch,
    );
    const transientTile = await transientAdapter.fetchTile(15, 28840, 12980);
    expect(transientTile).not.toBeNull();
    expect(transientTile!.source).toBe('gsi_dem10b');
    expect(transientTile!.isTransientFallback).toBe(true);
  });

  it('GooglePlacesNewAdapter calls places:searchText with searchAlongRouteParameters', async () => {
    const poly5 = EncodedPolyline.encode([start, end], 5);
    const mockFetch = vi.fn(async (url: unknown, init?: RequestInit) => {
      expect(String(url)).toBe(
        'https://places.googleapis.com/v1/places:searchText',
      );
      const headers = init?.headers as Record<string, string>;
      expect(headers['X-Goog-Api-Key']).toBe('test-key');
      expect(headers['X-Goog-FieldMask']).toContain('places.displayName');

      const body = JSON.parse(String(init?.body));
      expect(body.searchAlongRouteParameters.polyline.encodedPolyline).toBe(
        poly5.value,
      );

      return new Response(
        JSON.stringify({
          places: [
            {
              id: 'ChIJ_test',
              displayName: { text: 'Test Cycling Cafe' },
              location: { latitude: 35.175, longitude: 136.892 },
              rating: 4.6,
              userRatingCount: 84,
              googleMapsUri: 'https://maps.google.com/?cid=123',
              currentOpeningHours: { openNow: true },
            },
          ],
        }),
        { status: 200 },
      );
    });

    const adapter = new GooglePlacesNewAdapter(
      'test-key',
      3000,
      mockFetch as unknown as typeof fetch,
    );
    const spots = await adapter.searchAlongRoute({
      polyline5: poly5,
      categories: ['cafe'],
      maxResults: 5,
    });

    expect(spots).toHaveLength(1);
    expect(spots[0]!.name).toBe('Test Cycling Cafe');
    expect(spots[0]!.openNow).toBe(true);
  });

  it('GooglePlacesNewAdapter throws ExternalServiceError when all category requests fail', async () => {
    const poly5 = EncodedPolyline.encode([start, end], 5);
    const failingFetch = vi.fn(
      async () => new Response('Quota exceeded', { status: 429 }),
    );
    const adapter = new GooglePlacesNewAdapter(
      'test-key',
      3000,
      failingFetch as unknown as typeof fetch,
    );

    await expect(
      adapter.searchAlongRoute({
        polyline5: poly5,
        categories: ['cafe', 'restaurant'],
        maxResults: 5,
      }),
    ).rejects.toThrow(ExternalServiceError);

    // Partial failure (one category returns empty, another fails with 429) also throws
    // so an incomplete empty list is never cached.
    let partialCall = 0;
    const partialFailFetch = vi.fn(async () => {
      partialCall++;
      if (partialCall === 1) {
        return new Response(JSON.stringify({ places: [] }), { status: 200 });
      }
      return new Response('Quota exceeded', { status: 429 });
    });
    const partialAdapter = new GooglePlacesNewAdapter(
      'test-key',
      3000,
      partialFailFetch as unknown as typeof fetch,
    );
    await expect(
      partialAdapter.searchAlongRoute({
        polyline5: poly5,
        categories: ['cafe', 'restaurant'],
        maxResults: 5,
      }),
    ).rejects.toThrow(ExternalServiceError);
  });

  it('Redis tile binary codec compresses elevation tiles compactly and round-trips values and nulls', () => {
    const values: Array<number | null> = Array.from(
      { length: 256 * 256 },
      (_, idx) =>
        idx % 100 === 0 ? null : Number(((idx % 256) * 0.5).toFixed(2)),
    );
    const tile = { source: 'gsi_dem5a' as const, values };

    const encoded = encodeTileBinary(tile);
    const jsonSize = Buffer.byteLength(JSON.stringify(tile));
    // Binary deflate should be dramatically smaller than raw JSON
    expect(encoded.byteLength).toBeLessThan(jsonSize / 5);

    const decoded = decodeTileBinary(encoded);
    expect(decoded).not.toBeNull();
    expect(decoded).not.toBeUndefined();
    expect(decoded!.source).toBe('gsi_dem5a');
    expect(decoded!.values[0]).toBeNull();
    expect(decoded!.values[1]).toBeCloseTo(0.5, 2);
    expect(decoded!.values[255]).toBeCloseTo(127.5, 2);

    // Unaligned byteOffset slice decodes cleanly without RangeError
    const unaligned = Buffer.concat([Buffer.from([0xaa]), encoded]).subarray(1);
    const decodedUnaligned = decodeTileBinary(unaligned);
    expect(decodedUnaligned).not.toBeNull();
    expect(decodedUnaligned!.values[1]).toBeCloseTo(0.5, 2);

    // Negative cache marker round-trip
    const missingBuf = encodeTileBinary(null);
    expect(missingBuf.byteLength).toBe(1);
    expect(decodeTileBinary(missingBuf)).toBeNull();
  });
});
