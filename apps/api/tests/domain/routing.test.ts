import { describe, expect, it } from 'vitest';
import { ElevationGuidedCandidateSelector } from '../../src/domain/routing/candidateSelector.js';
import { DetourProbeStrategy } from '../../src/domain/routing/detourProbeStrategy.js';
import { RouteCostCalculator } from '../../src/domain/routing/routeCostCalculator.js';
import { RoutePreferences } from '../../src/domain/routing/routePreferences.js';
import { Coordinate } from '../../src/domain/shared/coordinate.js';
import { ValidationDomainError } from '../../src/domain/shared/errors.js';
import { EncodedPolyline } from '../../src/domain/shared/polyline.js';

describe('Routing Domain Layer', () => {
  const nagoyaStation = Coordinate.create(35.170915, 136.881537);
  const nagoyaCastle = Coordinate.create(35.181446, 136.906398);

  it('validates Coordinate bounds and calculates realistic Haversine distance', () => {
    expect(() => Coordinate.create(91, 136)).toThrow(ValidationDomainError);
    expect(() => Coordinate.create(35, -181)).toThrow(ValidationDomainError);

    const distKm = nagoyaStation.distanceTo(nagoyaCastle).kilometers;
    expect(distKm).toBeGreaterThan(2.0);
    expect(distKm).toBeLessThan(3.5);
  });

  it('round-trips precision-6 polyline to precision-5 accurately', () => {
    const coords = [
      nagoyaStation,
      Coordinate.create(35.1755, 136.8952),
      nagoyaCastle,
    ];
    const poly6 = EncodedPolyline.encode(coords, 6);
    const poly5 = poly6.toPrecision5();
    const decoded = poly5.decode();

    expect(poly5.precision).toBe(5);
    expect(decoded).toHaveLength(3);
    expect(decoded[0]!.lat).toBeCloseTo(nagoyaStation.lat, 4);
    expect(decoded[0]!.lon).toBeCloseTo(nagoyaStation.lon, 4);
    expect(decoded[2]!.lat).toBeCloseTo(nagoyaCastle.lat, 4);
  });

  it('generates distinct probes for one-way and loop routes', () => {
    const strategy = new DetourProbeStrategy();
    const oneWayProbes = strategy.generateProbes(
      nagoyaStation,
      nagoyaCastle,
      [],
      30,
      false,
    );
    expect(oneWayProbes.length).toBeGreaterThanOrEqual(12);
    expect(oneWayProbes[0]!.kind).toBe('one_way_single');

    const loopProbes = strategy.generateProbes(
      nagoyaStation,
      nagoyaStation,
      [],
      40,
      true,
    );
    expect(loopProbes.length).toBe(16);
    expect(loopProbes[0]!.kind).toBe('loop');
    expect(loopProbes[0]!.waypoints.length).toBe(2);
  });

  it('selects uphill candidates when higher elevation gain is requested', () => {
    const strategy = new DetourProbeStrategy();
    const selector = new ElevationGuidedCandidateSelector();
    const probes = strategy.generateProbes(
      nagoyaStation,
      nagoyaStation,
      [],
      40,
      true,
    );

    // Give probe #3 and #11 high elevation, probe #0 null (ocean), others flat
    const heights = probes.map((_, i) => {
      if (i === 0) return null;
      if (i === 3) return 450;
      if (i === 11) return 380;
      return 15;
    });

    const prefs = RoutePreferences.create({
      targetDistanceKm: 40,
      targetElevationGainM: 600,
      bikeType: 'road',
      hillPreference: 'hilly',
      isLoop: true,
    });

    const selected = selector.selectTopCandidates(
      probes,
      heights,
      50,
      10,
      prefs,
      4,
    );

    expect(selected.map((p) => p.id)).toContain(probes[3]!.id);
    expect(selected.map((p) => p.id)).not.toContain(probes[0]!.id);
  });

  it('penalizes distance/elevation error and backtracking in RouteCostCalculator', () => {
    const calc = new RouteCostCalculator();
    const prefs = RoutePreferences.create({
      targetDistanceKm: 30,
      targetElevationGainM: 300,
      bikeType: 'road',
      hillPreference: 'balanced',
      isLoop: false,
    });

    const cleanPath = Array.from({ length: 20 }, (_, i) =>
      nagoyaStation.offsetByKm(i * 0.5, 0),
    );
    const backtrackPath = [...cleanPath, ...[...cleanPath].reverse()];

    const goodCost = calc.calculate(
      { distanceMeters: 30_200, elevationGainMeters: 295, path: cleanPath },
      prefs,
    );
    const badCost = calc.calculate(
      {
        distanceMeters: 42_000,
        elevationGainMeters: 50,
        path: backtrackPath,
      },
      prefs,
    );

    expect(goodCost).toBeLessThan(badCost);

    const cyclewayRouteCost = calc.calculate(
      {
        distanceMeters: 30_000,
        elevationGainMeters: 300,
        path: cleanPath,
        roadQuality: {
          cyclewayRatio: 0.6,
          bikeFriendlyRatio: 0.85,
          arterialRatio: 0.02,
        },
      },
      prefs,
    );
    const arterialRouteCost = calc.calculate(
      {
        distanceMeters: 30_000,
        elevationGainMeters: 300,
        path: cleanPath,
        roadQuality: {
          cyclewayRatio: 0.0,
          bikeFriendlyRatio: 0.1,
          arterialRatio: 0.7,
        },
      },
      prefs,
    );
    expect(cyclewayRouteCost).toBeLessThan(arterialRouteCost);
  });
});
