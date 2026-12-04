import { describe, expect, it } from 'vitest';
import { ElevationNoiseFilter } from '../../src/domain/elevation/elevationNoiseFilter.js';
import { ElevationProfile } from '../../src/domain/elevation/elevationProfile.js';
import { PathResampler } from '../../src/domain/elevation/pathResampler.js';
import { TileCoordinate } from '../../src/domain/elevation/tileCoordinate.js';
import { Coordinate } from '../../src/domain/shared/coordinate.js';

describe('Elevation Domain Layer', () => {
  it('calculates valid zoom-15 GSI TileCoordinate', () => {
    const nagoya = Coordinate.create(35.170915, 136.881537);
    const tile = TileCoordinate.fromCoordinate(nagoya, 15);

    expect(tile.z).toBe(15);
    expect(tile.x).toBeGreaterThan(28000);
    expect(tile.y).toBeGreaterThan(12000);
    expect(tile.pixelX).toBeGreaterThanOrEqual(0);
    expect(tile.pixelX).toBeLessThanOrEqual(255);
    expect(tile.pixelY).toBeGreaterThanOrEqual(0);
    expect(tile.pixelY).toBeLessThanOrEqual(255);
    expect(tile.tileKey).toBe(`15/${tile.x}/${tile.y}`);
  });

  it('filters micro-oscillation noise using moving average + hysteresis', () => {
    const filter = new ElevationNoiseFilter({
      movingAverageWindow: 3,
      hysteresisMeters: 2.5,
    });

    // Flat road with +/- 1m GPS/DEM jitter should report 0m gain
    const jitteryFlat = [10, 11, 10, 11, 10, 11, 10, 11, 10];
    const flatResult = filter.filterAndAccumulate(jitteryFlat);
    expect(flatResult.totalGainM).toBe(0);
    expect(flatResult.totalLossM).toBe(0);

    // Steady climb from 10m to 110m should report ~100m gain
    const steadyClimb = [10, 20, 35, 50, 70, 90, 110];
    const climbResult = filter.filterAndAccumulate(steadyClimb);
    expect(climbResult.totalGainM).toBeGreaterThanOrEqual(90);
    expect(climbResult.totalGainM).toBeLessThanOrEqual(105);
  });

  it('resamples long path cleanly up to maxPoints cap', () => {
    const start = Coordinate.create(35.17, 136.88);
    const end = start.offsetByKm(10, 0); // 10km straight
    const resampler = new PathResampler();

    const samples = resampler.resample([start, end], 50, 100);
    expect(samples.length).toBeLessThanOrEqual(100);
    expect(samples.length).toBeGreaterThan(50);
    expect(samples[0]!.distanceFromStartM).toBe(0);
    expect(samples[samples.length - 1]!.distanceFromStartM).toBeGreaterThan(
      9500,
    );
  });

  it('builds ElevationProfile with grade percentages', () => {
    const profile = ElevationProfile.fromRawSamples(
      'gsi_dem5a',
      [0, 100, 200, 300],
      [10, 20, 30, 40],
      new ElevationNoiseFilter({ movingAverageWindow: 1, hysteresisMeters: 2 }),
    );

    expect(profile.source).toBe('gsi_dem5a');
    expect(profile.summary.totalElevationGainM).toBe(30);
    expect(profile.samples[1]!.gradePct).toBeCloseTo(10.0, 1);
  });
});
