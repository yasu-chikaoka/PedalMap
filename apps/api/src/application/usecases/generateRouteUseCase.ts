import { randomUUID } from 'node:crypto';
import { ElevationNoiseFilter } from '../../domain/elevation/elevationNoiseFilter.js';
import { ElevationProfile } from '../../domain/elevation/elevationProfile.js';
import { PathResampler } from '../../domain/elevation/pathResampler.js';
import { ElevationGuidedCandidateSelector } from '../../domain/routing/candidateSelector.js';
import { DetourProbeStrategy } from '../../domain/routing/detourProbeStrategy.js';
import { RouteCostCalculator } from '../../domain/routing/routeCostCalculator.js';
import {
  AlternativeRoute,
  RoutePlan,
  RouteSummary,
} from '../../domain/routing/routePlan.js';
import { RoutePreferences } from '../../domain/routing/routePreferences.js';
import {
  IRoutingEnginePort,
  RawRouteResult,
  RoadQualityMetrics,
} from '../../domain/routing/routingEnginePort.js';
import { Coordinate } from '../../domain/shared/coordinate.js';
import { Distance } from '../../domain/shared/distance.js';
import { RouteNotFoundError } from '../../domain/shared/errors.js';

export interface GenerateRouteCommand {
  readonly start: Coordinate;
  readonly end: Coordinate;
  readonly waypoints: readonly Coordinate[];
  readonly preferences: RoutePreferences;
}

interface EvaluatedRoute {
  readonly raw: RawRouteResult;
  readonly profile: ElevationProfile;
  readonly cost: number;
  readonly path: readonly Coordinate[];
  readonly roadQuality: RoadQualityMetrics | null;
}

export class GenerateRouteUseCase {
  constructor(
    private readonly routingEngine: IRoutingEnginePort,
    private readonly probeStrategy = new DetourProbeStrategy(),
    private readonly candidateSelector = new ElevationGuidedCandidateSelector(),
    private readonly costCalculator = new RouteCostCalculator(),
    private readonly pathResampler = new PathResampler(),
    private readonly noiseFilter = new ElevationNoiseFilter(),
  ) {}

  async execute(
    command: GenerateRouteCommand,
    signal?: AbortSignal,
  ): Promise<RoutePlan> {
    const effectiveEnd = command.preferences.isLoop
      ? command.start
      : command.end;

    // 1. Baseline evaluation (unless loop with zero waypoints where start === end gives 0m route)
    const isDegenerateLoop =
      command.waypoints.length === 0 &&
      command.start.distanceTo(effectiveEnd).meters < 200;

    const evaluatedPool: EvaluatedRoute[] = [];

    if (!isDegenerateLoop) {
      const baselineRawRoutes = await this.routingEngine.computeRoute(
        {
          start: command.start,
          end: effectiveEnd,
          waypoints: command.waypoints,
          bikeType: command.preferences.bikeType,
          hillPreference: command.preferences.hillPreference,
          roadPreference: command.preferences.roadPreference,
          alternates: 2,
        },
        signal,
      );

      const evaluatedBaselines = await this.evaluateRoutesInParallel(
        baselineRawRoutes,
        command.preferences,
        signal,
      );
      evaluatedPool.push(...evaluatedBaselines);

      // Short-circuit if no optimization requested or baseline already satisfies preferences
      if (evaluatedPool.length > 0) {
        evaluatedPool.sort((a, b) => a.cost - b.cost);
        const bestBaseline = evaluatedPool[0]!;
        if (
          !command.preferences.requiresOptimization ||
          command.preferences.isSatisfiedBy(
            bestBaseline.raw.distanceMeters,
            bestBaseline.profile.summary.totalElevationGainM,
          )
        ) {
          return this.toRoutePlan(evaluatedPool);
        }
      }
    }

    // 2. Elevation-guided probe generation & 1-shot batch height screening
    const probes = this.probeStrategy.generateProbes(
      command.start,
      effectiveEnd,
      command.waypoints,
      command.preferences.targetDistanceKm,
      command.preferences.isLoop,
    );

    const anchorCoords = [command.start, ...probes.map((p) => p.anchorPoint)];
    const batchHeights = await this.routingEngine
      .sampleHeights(anchorCoords, signal)
      .catch(() => anchorCoords.map(() => null));

    const startElevationM = batchHeights[0] ?? 0;
    const probeElevations = batchHeights.slice(1);
    const baselineElevationGainM =
      evaluatedPool[0]?.profile.summary.totalElevationGainM ?? 0;

    const topProbes = this.candidateSelector.selectTopCandidates(
      probes,
      probeElevations,
      baselineElevationGainM,
      startElevationM,
      command.preferences,
      5,
    );

    // 3. Parallel candidate routing & evaluation
    const routeResults = await Promise.allSettled(
      topProbes.map((probe) =>
        this.routingEngine.computeRoute(
          {
            start: command.start,
            end: effectiveEnd,
            waypoints: probe.waypoints,
            bikeType: command.preferences.bikeType,
            hillPreference: command.preferences.hillPreference,
            roadPreference: command.preferences.roadPreference,
            alternates: 0,
          },
          signal,
        ),
      ),
    );

    const candidateRawRoutes: RawRouteResult[] = [];
    for (const settled of routeResults) {
      if (settled.status === 'fulfilled' && settled.value.length > 0) {
        candidateRawRoutes.push(settled.value[0]!);
      }
    }

    const evaluatedCandidates = await this.evaluateRoutesInParallel(
      candidateRawRoutes,
      command.preferences,
      signal,
    );
    evaluatedPool.push(...evaluatedCandidates);

    if (evaluatedPool.length === 0) {
      throw new RouteNotFoundError();
    }

    evaluatedPool.sort((a, b) => a.cost - b.cost);
    return this.toRoutePlan(evaluatedPool);
  }

  private async evaluateRoutesInParallel(
    rawRoutes: readonly RawRouteResult[],
    preferences: RoutePreferences,
    signal?: AbortSignal,
  ): Promise<EvaluatedRoute[]> {
    const settled = await Promise.allSettled(
      rawRoutes.map(async (raw): Promise<EvaluatedRoute> => {
        const decoded = raw.polyline.decode();
        const resampled = this.pathResampler.resample(decoded, 100, 200);
        const coords = resampled.map((r) => r.coordinate);
        const distances = resampled.map((r) => r.distanceFromStartM);

        const [rawHeights, roadQuality] = await Promise.all([
          this.routingEngine
            .sampleHeights(coords, signal)
            .catch(() => coords.map(() => 0)),
          this.routingEngine.analyzeRoadQuality
            ? this.routingEngine
                .analyzeRoadQuality(raw.polyline, signal)
                .catch(() => null)
            : Promise.resolve(null),
        ]);

        const cleanHeights = this.fillMissingHeights(rawHeights);
        const profile = ElevationProfile.fromRawSamples(
          'valhalla',
          distances,
          cleanHeights,
          this.noiseFilter,
        );

        const cost = this.costCalculator.calculate(
          {
            distanceMeters: raw.distanceMeters,
            elevationGainMeters: profile.summary.totalElevationGainM,
            path: coords,
            roadQuality,
          },
          preferences,
        );

        return { raw, profile, cost, path: coords, roadQuality };
      }),
    );

    return settled
      .filter(
        (item): item is PromiseFulfilledResult<EvaluatedRoute> =>
          item.status === 'fulfilled',
      )
      .map((item) => item.value);
  }

  private fillMissingHeights(heights: readonly (number | null)[]): number[] {
    let lastValid = heights.find((h): h is number => h !== null) ?? 0;
    return heights.map((h) => {
      if (h !== null && Number.isFinite(h)) {
        lastValid = h;
        return h;
      }
      return lastValid;
    });
  }

  private toRoutePlan(sortedPool: readonly EvaluatedRoute[]): RoutePlan {
    const best = sortedPool[0]!;
    const bestPolyline5 = best.raw.polyline.toPrecision5();

    const alternatives: AlternativeRoute[] = [];
    const seenGeometries = new Set<string>([bestPolyline5.value]);

    for (const candidate of sortedPool.slice(1)) {
      if (alternatives.length >= 2) {
        break;
      }
      const poly5 = candidate.raw.polyline.toPrecision5();
      if (seenGeometries.has(poly5.value)) {
        continue;
      }
      seenGeometries.add(poly5.value);
      alternatives.push({
        summary: this.toSummary(candidate),
        polyline5: poly5,
      });
    }

    return new RoutePlan(
      `rt_${randomUUID().slice(0, 12)}`,
      this.toSummary(best),
      bestPolyline5,
      best.profile.samples,
      alternatives,
    );
  }

  private toSummary(evaluated: EvaluatedRoute): RouteSummary {
    return {
      distance: Distance.fromMeters(evaluated.raw.distanceMeters),
      estimatedMovingTimeSeconds: Math.round(evaluated.raw.durationSeconds),
      elevation: evaluated.profile.summary,
      elevationSource: evaluated.profile.source,
      ...(evaluated.roadQuality
        ? {
            cyclewayRatioPct: Math.round(
              evaluated.roadQuality.bikeFriendlyRatio * 100,
            ),
          }
        : {}),
    };
  }
}
