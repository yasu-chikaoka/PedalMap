import { describe, expect, it } from 'vitest';
import { ElevationGuidedCandidateSelector } from '../../src/domain/routing/candidateSelector.js';
import { DetourProbeStrategy } from '../../src/domain/routing/detourProbeStrategy.js';
import { RoadQualityAnalyzer } from '../../src/domain/routing/roadQualityAnalyzer.js';
import { RouteCostCalculator } from '../../src/domain/routing/routeCostCalculator.js';
import { RoutePreferences } from '../../src/domain/routing/routePreferences.js';
import { RouteSafetyPolicy } from '../../src/domain/routing/routeSafetyPolicy.js';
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

  it('generates distinct probes for one-way and radial/loop routes', () => {
    const strategy = new DetourProbeStrategy();
    // Long one-way (Nagoya -> Inuyama ~25km, target 30km) uses one_way_single
    const inuyama = Coordinate.create(35.3883, 136.9392);
    const oneWayProbes = strategy.generateProbes(
      nagoyaStation,
      inuyama,
      [],
      30,
      false,
    );
    expect(oneWayProbes.length).toBeGreaterThanOrEqual(12);
    expect(oneWayProbes[0]!.kind).toBe('one_way_single');

    // Loop or short start->end with long target uses 360-deg 24 radial arc probes
    const loopProbes = strategy.generateProbes(
      nagoyaStation,
      nagoyaStation,
      [],
      40,
      true,
    );
    expect(loopProbes.length).toBe(24);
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
          quietRoadRatio: 0.25,
          residentialRatio: 0.05,
          bikeFriendlyRatio: 0.78,
          arterialRatio: 0.02,
          stepsCount: 0,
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
          quietRoadRatio: 0.1,
          residentialRatio: 0.05,
          bikeFriendlyRatio: 0.08,
          arterialRatio: 0.7,
          stepsCount: 2,
        },
      },
      prefs,
    );
    expect(cyclewayRouteCost).toBeLessThan(arterialRouteCost);

    // Explicit targetCyclewayRatioPct enforces shortfall penalty & isSatisfiedBy check
    const strictCyclePrefs = RoutePreferences.create({
      targetDistanceKm: 30,
      targetElevationGainM: 0,
      targetCyclewayRatioPct: 60,
      bikeType: 'road',
      hillPreference: 'balanced',
      roadPreference: 'balanced',
      isLoop: false,
    });
    expect(strictCyclePrefs.isSatisfiedBy(30_000, 100, 45)).toBe(false);
    expect(strictCyclePrefs.isSatisfiedBy(30_000, 100, 65)).toBe(true);
    expect(strictCyclePrefs.isSatisfiedBy(30_000, 100, 90)).toBe(false);

    // Low target (20%) prefers route near 20% over over-shot 75% route
    const lowCyclePrefs = RoutePreferences.create({
      targetDistanceKm: 30,
      targetElevationGainM: 0,
      targetCyclewayRatioPct: 20,
      bikeType: 'road',
      hillPreference: 'balanced',
      roadPreference: 'cycleway',
      isLoop: false,
    });
    const nearLowCost = calc.calculate(
      {
        distanceMeters: 30_000,
        elevationGainMeters: 100,
        path: cleanPath,
        roadQuality: {
          cyclewayRatio: 0.1,
          quietRoadRatio: 0.15,
          residentialRatio: 0.0,
          bikeFriendlyRatio: 0.2,
          arterialRatio: 0.2,
          stepsCount: 0,
        },
      },
      lowCyclePrefs,
    );
    const overshootCost = calc.calculate(
      {
        distanceMeters: 30_000,
        elevationGainMeters: 100,
        path: cleanPath,
        roadQuality: {
          cyclewayRatio: 0.5,
          quietRoadRatio: 0.4,
          residentialRatio: 0.0,
          bikeFriendlyRatio: 0.76,
          arterialRatio: 0.0,
          stepsCount: 0,
        },
      },
      lowCyclePrefs,
    );
    expect(nearLowCost).toBeLessThan(overshootCost);

    const metCost = calc.calculate(
      {
        distanceMeters: 31_500,
        elevationGainMeters: 100,
        path: cleanPath,
        roadQuality: {
          cyclewayRatio: 0.35,
          quietRoadRatio: 0.45,
          residentialRatio: 0.05,
          bikeFriendlyRatio: 0.65,
          arterialRatio: 0.05,
          stepsCount: 0,
        },
      },
      strictCyclePrefs,
    );
    const missedCost = calc.calculate(
      {
        distanceMeters: 30_000,
        elevationGainMeters: 100,
        path: cleanPath,
        roadQuality: {
          cyclewayRatio: 0.05,
          quietRoadRatio: 0.15,
          residentialRatio: 0.15,
          bikeFriendlyRatio: 0.19,
          arterialRatio: 0.4,
          stepsCount: 0,
        },
      },
      strictCyclePrefs,
    );
    expect(metCost).toBeLessThan(missedCost);

    // Steps and zig-zag sharp turns increase cost
    const withStepsCost = calc.calculate(
      {
        distanceMeters: 30_000,
        elevationGainMeters: 300,
        path: cleanPath,
        roadQuality: {
          cyclewayRatio: 0.6,
          quietRoadRatio: 0.25,
          residentialRatio: 0.05,
          bikeFriendlyRatio: 0.78,
          arterialRatio: 0.02,
          stepsCount: 2,
        },
      },
      prefs,
    );
    expect(withStepsCost).toBeGreaterThan(cyclewayRouteCost);
  });

  it('RouteSafetyPolicy penalizes high-speed car roads, tunnels, and low-visibility alleys', () => {
    const policy = new RouteSafetyPolicy();
    const cleanPath = Array.from({ length: 20 }, (_, i) =>
      nagoyaStation.offsetByKm(i * 0.5, 0),
    );

    const safe = policy.evaluate(
      {
        cyclewayRatio: 0.4,
        quietRoadRatio: 0.4,
        residentialRatio: 0.1,
        bikeFriendlyRatio: 0.69,
        arterialRatio: 0.02,
        highSpeedCarRoadRatio: 0.03,
        lowVisibilityRatio: 0.05,
        tunnelRatio: 0,
        poorSurfaceRatio: 0.01,
        stepsCount: 0,
      },
      cleanPath,
      10_000,
      'road',
    );

    const hazardous = policy.evaluate(
      {
        cyclewayRatio: 0.05,
        quietRoadRatio: 0.1,
        residentialRatio: 0.2,
        bikeFriendlyRatio: 0.17,
        arterialRatio: 0.35,
        highSpeedCarRoadRatio: 0.4,
        lowVisibilityRatio: 0.3,
        tunnelRatio: 0.05,
        poorSurfaceRatio: 0.1,
        stepsCount: 0,
      },
      cleanPath,
      10_000,
      'road',
    );

    expect(safe.safetyScore).toBeGreaterThan(hazardous.safetyScore);
    expect(safe.riskPenalty).toBeLessThan(hazardous.riskPenalty);
    expect(safe.requiresSaferAlternative).toBe(false);
    expect(hazardous.requiresSaferAlternative).toBe(true);
  });

  it('RouteCostCalculator differentiates flat vs hilly preference when no explicit elevation target is set', () => {
    const calc = new RouteCostCalculator();
    const cleanPath = Array.from({ length: 20 }, (_, i) =>
      nagoyaStation.offsetByKm(i * 0.5, 0),
    );
    const flatPrefs = RoutePreferences.create({
      targetDistanceKm: 30,
      targetElevationGainM: 0,
      bikeType: 'road',
      hillPreference: 'flat',
      isLoop: false,
    });
    const hillyPrefs = RoutePreferences.create({
      targetDistanceKm: 30,
      targetElevationGainM: 0,
      bikeType: 'road',
      hillPreference: 'hilly',
      isLoop: false,
    });

    const flatRoute = {
      distanceMeters: 30_000,
      elevationGainMeters: 40,
      maxGradePct: 2.0,
      path: cleanPath,
    };
    const hillyRoute = {
      distanceMeters: 30_000,
      elevationGainMeters: 450,
      maxGradePct: 9.0,
      path: cleanPath,
    };

    expect(calc.calculate(flatRoute, flatPrefs)).toBeLessThan(
      calc.calculate(hillyRoute, flatPrefs),
    );
    expect(calc.calculate(hillyRoute, hillyPrefs)).toBeLessThan(
      calc.calculate(flatRoute, hillyPrefs),
    );
  });

  it('iterative douglasPeucker handles long polylines safely and decode rejects malformed input', () => {
    const longPath = Array.from({ length: 4000 }, (_, i) =>
      nagoyaStation.offsetByKm(i * 0.01, Math.sin(i * 0.05) * 0.05),
    );
    const poly = EncodedPolyline.encode(longPath, 5);
    const simplified = poly.simplify(100);
    expect(simplified.decode().length).toBeLessThan(longPath.length);
    expect(simplified.decode().length).toBeGreaterThanOrEqual(2);

    // Malformed byte (< 63 ASCII) and endless continuation bytes
    expect(() => EncodedPolyline.fromPrecision5('!!!').decode()).toThrow(
      ValidationDomainError,
    );
    expect(() => EncodedPolyline.fromPrecision5('~~~~~~~~~~').decode()).toThrow(
      ValidationDomainError,
    );
  });

  it('RoadQualityAnalyzer classifies road edges purely in the domain layer', () => {
    const analyzer = new RoadQualityAnalyzer();
    const metrics = analyzer.analyze([
      { lengthKm: 4.0, use: 'cycleway', surface: 'paved_smooth' },
      {
        lengthKm: 3.0,
        roadClass: 'unclassified',
        speedLimitKmh: 30,
        surface: 'paved',
      },
      {
        lengthKm: 2.0,
        roadClass: 'primary',
        speedLimitKmh: 60,
        laneCount: 4,
        hasShoulder: false,
      },
      { lengthKm: 1.0, use: 'steps' },
    ]);

    expect(metrics).not.toBeNull();
    expect(metrics!.cyclewayRatio).toBeCloseTo(0.4, 2);
    expect(metrics!.quietRoadRatio).toBeCloseTo(0.3, 2);
    expect(metrics!.arterialRatio).toBeCloseTo(0.2, 2);
    expect(metrics!.highSpeedCarRoadRatio).toBeCloseTo(0.2, 2);
    expect(metrics!.stepsCount).toBe(1);
    expect(metrics!.bikeFriendlyRatio).toBeCloseTo(0.4 + 0.3 * 0.65, 2);
  });

  it('DetourProbeStrategy avoids 15km inflation for short point-to-point routes without target distance and respects waypoint cap', () => {
    const strategy = new DetourProbeStrategy();
    // 2.5km short one-way with targetDistanceKm = 0 should generate local one-way probes, not 15km radial loops
    const probes = strategy.generateProbes(
      nagoyaStation,
      nagoyaCastle,
      [],
      0,
      false,
    );
    expect(probes.length).toBeGreaterThan(0);
    expect(probes[0]!.kind).toBe('one_way_single');
    for (const probe of probes) {
      expect(
        probe.anchorPoint.distanceTo(nagoyaStation).kilometers,
      ).toBeLessThan(6);
    }

    // 10 fixed waypoints leaves 0 slots -> no probes exceed cap
    const tenWaypoints = Array.from({ length: 10 }, (_, i) =>
      nagoyaStation.offsetByKm(i * 0.2, 0),
    );
    expect(
      strategy.generateProbes(
        nagoyaStation,
        nagoyaCastle,
        tenWaypoints,
        20,
        false,
      ),
    ).toEqual([]);
  });

  it('RouteCostCalculator penalizes excessive unrequested detours when targetDistanceKm is 0', () => {
    const calc = new RouteCostCalculator();
    const cleanPath = Array.from({ length: 10 }, (_, i) =>
      nagoyaStation.offsetByKm(i * 0.3, 0),
    );
    const flatNoDistPrefs = RoutePreferences.create({
      targetDistanceKm: 0,
      targetElevationGainM: 0,
      bikeType: 'road',
      hillPreference: 'flat',
      isLoop: false,
    });

    const normalCost = calc.calculate(
      {
        distanceMeters: 3_000,
        elevationGainMeters: 25,
        baselineDistanceMeters: 2_800,
        path: cleanPath,
      },
      flatNoDistPrefs,
    );
    const hugeDetourCost = calc.calculate(
      {
        distanceMeters: 15_000,
        elevationGainMeters: 10,
        baselineDistanceMeters: 2_800,
        path: cleanPath,
      },
      flatNoDistPrefs,
    );
    expect(normalCost).toBeLessThan(hugeDetourCost);
  });
});
