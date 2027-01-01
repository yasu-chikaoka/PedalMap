import { describe, expect, it } from 'vitest';
import {
  CoordinateDtoSchema,
  ElevationProfileRequestSchema,
  GenerateRouteRequestSchema,
  MAX_POLYLINE_LENGTH,
  SpotsAlongRouteRequestSchema,
} from '../src/index.js';

describe('Shared API contract schemas', () => {
  it('validates valid coordinates and rejects out-of-range coordinates', () => {
    expect(
      CoordinateDtoSchema.safeParse({ lat: 35.170915, lon: 136.881537 })
        .success,
    ).toBe(true);
    expect(
      CoordinateDtoSchema.safeParse({ lat: 95, lon: 136.88 }).success,
    ).toBe(false);
    expect(
      CoordinateDtoSchema.safeParse({ lat: 35.17, lon: 200 }).success,
    ).toBe(false);
  });

  it('applies defaults to GenerateRouteRequestSchema', () => {
    const parsed = GenerateRouteRequestSchema.parse({
      start: { lat: 35.170915, lon: 136.881537 },
      end: { lat: 35.181446, lon: 136.906398 },
    });

    expect(parsed.waypoints).toEqual([]);
    expect(parsed.preferences).toEqual({
      target_distance_km: 0,
      target_elevation_gain_m: 0,
      target_cycleway_ratio_pct: 0,
      bike_type: 'road',
      hill_preference: 'balanced',
      road_preference: 'cycleway',
      loop: false,
    });
  });

  it('rejects more than 10 waypoints', () => {
    const waypoints = Array.from({ length: 11 }, (_, i) => ({
      lat: 35 + i * 0.01,
      lon: 136.8,
    }));
    const result = GenerateRouteRequestSchema.safeParse({
      start: { lat: 35.17, lon: 136.88 },
      end: { lat: 35.18, lon: 136.9 },
      waypoints,
    });
    expect(result.success).toBe(false);
  });

  it('applies defaults to ElevationProfileRequestSchema and SpotsAlongRouteRequestSchema', () => {
    const elev = ElevationProfileRequestSchema.parse({
      geometry: '_p~iF~ps|U',
    });
    expect(elev.sample_interval_m).toBe(50);

    const spots = SpotsAlongRouteRequestSchema.parse({
      geometry: '_p~iF~ps|U',
    });
    expect(spots.categories).toEqual([
      'cafe',
      'restaurant',
      'convenience_store',
    ]);
    expect(spots.max_results).toBe(10);
    expect(spots.max_detour_m).toBe(1000);
  });

  it('accepts polylines at MAX_POLYLINE_LENGTH and rejects oversized ones', () => {
    const exactLimit = 'a'.repeat(MAX_POLYLINE_LENGTH);
    expect(
      ElevationProfileRequestSchema.safeParse({ geometry: exactLimit }).success,
    ).toBe(true);
    expect(
      SpotsAlongRouteRequestSchema.safeParse({ geometry: exactLimit }).success,
    ).toBe(true);

    const huge = 'a'.repeat(MAX_POLYLINE_LENGTH + 1);
    expect(
      ElevationProfileRequestSchema.safeParse({ geometry: huge }).success,
    ).toBe(false);
    expect(
      SpotsAlongRouteRequestSchema.safeParse({ geometry: huge }).success,
    ).toBe(false);
  });
});
