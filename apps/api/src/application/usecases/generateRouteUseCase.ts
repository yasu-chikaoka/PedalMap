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
import { RouteSafetyPolicy } from '../../domain/routing/routeSafetyPolicy.js';
import {
  IRoutingEnginePort,
  RawRouteResult,
  RoadQualityMetrics,
} from '../../domain/routing/routingEnginePort.js';
import { Coordinate } from '../../domain/shared/coordinate.js';
import { Distance } from '../../domain/shared/distance.js';
import { RouteNotFoundError } from '../../domain/shared/errors.js';
import { simplifyCoordinates } from '../../domain/shared/polyline.js';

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
  readonly detailedPath: readonly Coordinate[];
  readonly roadQuality: RoadQualityMetrics | null;
  readonly safetyScore?: number | undefined;
}

export class GenerateRouteUseCase {
  private readonly costCalculator: RouteCostCalculator;

  constructor(
    private readonly routingEngine: IRoutingEnginePort,
    private readonly probeStrategy = new DetourProbeStrategy(),
    private readonly candidateSelector = new ElevationGuidedCandidateSelector(),
    costCalculator?: RouteCostCalculator,
    private readonly pathResampler = new PathResampler(),
    private readonly noiseFilter = new ElevationNoiseFilter(),
    private readonly safetyPolicy = new RouteSafetyPolicy(),
  ) {
    this.costCalculator =
      costCalculator ?? new RouteCostCalculator(this.safetyPolicy);
  }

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
    let baselineRequiresSaferAlternative = false;
    let baselineDistanceMeters: number | undefined;

    if (!isDegenerateLoop) {
      const baselineRawRoutes = await this.routingEngine.computeRoute(
        {
          start: command.start,
          end: effectiveEnd,
          waypoints: command.waypoints,
          bikeType: command.preferences.bikeType,
          hillPreference: command.preferences.hillPreference,
          roadPreference: command.preferences.roadPreference,
          targetCyclewayRatioPct: command.preferences.targetCyclewayRatioPct,
          alternates: 2,
        },
        signal,
      );

      const evaluatedBaselines = await this.evaluateRoutesInParallel(
        baselineRawRoutes,
        command.preferences,
        undefined,
        baselineRawRoutes.length,
        signal,
      );
      evaluatedPool.push(...evaluatedBaselines);

      // Short-circuit if no optimization requested or baseline already satisfies preferences
      if (evaluatedPool.length > 0) {
        evaluatedPool.sort((a, b) => a.cost - b.cost);
        const bestBaseline = evaluatedPool[0]!;
        baselineDistanceMeters = bestBaseline.raw.distanceMeters;
        const bestCyclewayRatioPct = bestBaseline.roadQuality
          ? Math.round(bestBaseline.roadQuality.bikeFriendlyRatio * 100)
          : undefined;
        const baselineSafety = this.safetyPolicy.evaluate(
          bestBaseline.roadQuality,
          bestBaseline.detailedPath,
          bestBaseline.raw.distanceMeters,
          command.preferences.bikeType,
        );
        baselineRequiresSaferAlternative =
          baselineSafety.requiresSaferAlternative &&
          command.preferences.roadPreference !== 'direct';

        if (
          !baselineRequiresSaferAlternative &&
          (!command.preferences.requiresOptimization ||
            command.preferences.isSatisfiedBy(
              bestBaseline.raw.distanceMeters,
              bestBaseline.profile.summary.totalElevationGainM,
              bestCyclewayRatioPct,
            ))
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
      6,
    );

    // 3. Parallel candidate routing & two-stage evaluation
    // When a specific cycleway ratio is targeted, vary the effective target slightly
    // around feedback-adjusted values so the candidate pool spans the desired ratio.
    const baselineActualPct = evaluatedPool[0]?.roadQuality
      ? Math.round(evaluatedPool[0].roadQuality.bikeFriendlyRatio * 100)
      : undefined;

    const effectiveProbeRoadPref =
      baselineRequiresSaferAlternative &&
      !command.preferences.hasCyclewayRatioTarget
        ? 'cycleway'
        : command.preferences.roadPreference;

    const effectiveProbeHillPref = command.preferences.hasElevationTarget
      ? command.preferences.targetElevationGainM > baselineElevationGainM + 40
        ? 'hilly'
        : command.preferences.targetElevationGainM < baselineElevationGainM - 40
          ? 'flat'
          : command.preferences.hillPreference
      : command.preferences.hillPreference;

    const candidateTasks: Array<Promise<RawRouteResult[]>> = topProbes.map(
      (probe, idx) => {
        let candidateTargetPct = command.preferences.targetCyclewayRatioPct;
        if (
          command.preferences.hasCyclewayRatioTarget &&
          baselineActualPct !== undefined
        ) {
          const feedbackDelta =
            command.preferences.targetCyclewayRatioPct - baselineActualPct;
          const spreadOffsets = [0, 15, -15, 30, -30, 0];
          const offset = spreadOffsets[idx % spreadOffsets.length] ?? 0;
          candidateTargetPct = Math.max(
            1,
            Math.min(
              100,
              Math.round(
                command.preferences.targetCyclewayRatioPct +
                  feedbackDelta * 0.6 +
                  offset,
              ),
            ),
          );
        }

        return this.routingEngine.computeRoute(
          {
            start: command.start,
            end: effectiveEnd,
            waypoints: probe.waypoints,
            bikeType: command.preferences.bikeType,
            hillPreference: effectiveProbeHillPref,
            roadPreference: effectiveProbeRoadPref,
            targetCyclewayRatioPct: candidateTargetPct,
            alternates: 0,
          },
          signal,
        );
      },
    );

    // When safety fallback triggers on a non-cycleway baseline, also query direct safer alternates
    if (
      baselineRequiresSaferAlternative &&
      !isDegenerateLoop &&
      command.preferences.roadPreference !== 'cycleway'
    ) {
      candidateTasks.push(
        this.routingEngine.computeRoute(
          {
            start: command.start,
            end: effectiveEnd,
            waypoints: command.waypoints,
            bikeType: command.preferences.bikeType,
            hillPreference: command.preferences.hillPreference,
            roadPreference: 'cycleway',
            targetCyclewayRatioPct: 0,
            alternates: 2,
          },
          signal,
        ),
      );
    }

    const routeResults = await Promise.allSettled(candidateTasks);

    // Deduplicate identical candidate routes before querying heights/attributes
    const routeIdentity = (raw: RawRouteResult) =>
      `${raw.polyline.value}:${raw.distanceMeters}`;
    const seenRawGeometries = new Set<string>(
      evaluatedPool.map((item) => routeIdentity(item.raw)),
    );
    const candidateRawRoutes: RawRouteResult[] = [];
    for (const settled of routeResults) {
      if (settled.status === 'fulfilled' && settled.value.length > 0) {
        for (const raw of settled.value) {
          const key = routeIdentity(raw);
          if (!seenRawGeometries.has(key)) {
            seenRawGeometries.add(key);
            candidateRawRoutes.push(raw);
          }
        }
      }
    }

    // Bound /trace_attributes calls to at most 6 candidates (4 by default; up to 6
    // when cycleway ratio targeting or safety fallback is active).
    const maxRoadQualityChecks =
      command.preferences.hasCyclewayRatioTarget ||
      baselineRequiresSaferAlternative
        ? Math.min(6, candidateRawRoutes.length)
        : 4;
    const evaluatedCandidates = await this.evaluateRoutesInParallel(
      candidateRawRoutes,
      command.preferences,
      baselineDistanceMeters,
      maxRoadQualityChecks,
      signal,
    );
    evaluatedPool.push(...evaluatedCandidates);

    if (evaluatedPool.length === 0) {
      throw new RouteNotFoundError();
    }

    // Always rank road-quality-evaluated candidates ahead of unevaluated fallback
    // candidates so unpenalized prelimCost can never outrank safety-evaluated routes.
    evaluatedPool.sort((a, b) => {
      const aEvaluated = a.roadQuality !== null ? 0 : 1;
      const bEvaluated = b.roadQuality !== null ? 0 : 1;
      if (aEvaluated !== bEvaluated) {
        return aEvaluated - bEvaluated;
      }
      return a.cost - b.cost;
    });
    return this.toRoutePlan(evaluatedPool);
  }

  private async evaluateRoutesInParallel(
    rawRoutes: readonly RawRouteResult[],
    preferences: RoutePreferences,
    baselineDistanceMeters: number | undefined,
    maxRoadQualityChecks: number,
    signal?: AbortSignal,
  ): Promise<EvaluatedRoute[]> {
    if (rawRoutes.length === 0) {
      return [];
    }

    // Stage A: Parallel elevation sampling & preliminary cost (no /trace_attributes yet)
    const stageASettled = await Promise.allSettled(
      rawRoutes.map(async (raw) => {
        const decoded = raw.polyline.decode();
        // Simplify micro-vertices (15m tolerance) so turn/blind-curve counts capture real
        // street corners without inflating on densely-mapped smooth curves.
        const detailedPath = simplifyCoordinates(decoded, 15);
        const resampled = this.pathResampler.resample(decoded, 100, 200);
        const coords = resampled.map((r) => r.coordinate);
        const distances = resampled.map((r) => r.distanceFromStartM);

        const rawHeights = await this.routingEngine
          .sampleHeights(coords, signal)
          .catch(() => coords.map(() => null));

        const cleanHeights = this.fillMissingHeights(rawHeights, distances);
        const profile = ElevationProfile.fromRawSamples(
          'valhalla',
          distances,
          cleanHeights,
          this.noiseFilter,
        );

        const maxGradePct = profile.samples.reduce(
          (max, sample) => Math.max(max, sample.gradePct),
          0,
        );

        const prelimCost = this.costCalculator.calculate(
          {
            distanceMeters: raw.distanceMeters,
            elevationGainMeters: profile.summary.totalElevationGainM,
            maxGradePct,
            path: coords,
            detailedPath,
            baselineDistanceMeters,
            roadQuality: null,
          },
          preferences,
        );

        return {
          raw,
          profile,
          maxGradePct,
          prelimCost,
          path: coords,
          detailedPath,
        };
      }),
    );

    const stageA = stageASettled
      .filter(
        (
          item,
        ): item is PromiseFulfilledResult<{
          raw: RawRouteResult;
          profile: ElevationProfile;
          maxGradePct: number;
          prelimCost: number;
          path: Coordinate[];
          detailedPath: Coordinate[];
        }> => item.status === 'fulfilled',
      )
      .map((item) => item.value);

    if (stageA.length === 0) {
      return [];
    }

    stageA.sort((a, b) => a.prelimCost - b.prelimCost);
    const analyzeFn = this.routingEngine.analyzeRoadQuality;

    if (!analyzeFn || maxRoadQualityChecks <= 0) {
      return stageA.map((item) => ({
        raw: item.raw,
        profile: item.profile,
        cost: item.prelimCost,
        path: item.path,
        detailedPath: item.detailedPath,
        roadQuality: null,
      }));
    }

    // Stage B: Run /trace_attributes on the shortlisted candidates while keeping
    // remaining Stage A candidates available as fallback alternatives.
    const shortlisted = stageA.slice(0, maxRoadQualityChecks);
    const remaining = stageA.slice(maxRoadQualityChecks);
    const enriched = await Promise.all(
      shortlisted.map(async (item): Promise<EvaluatedRoute> => {
        const roadQuality = await analyzeFn
          .call(this.routingEngine, item.raw.polyline, signal)
          .catch(() => null);

        const cost = this.costCalculator.calculate(
          {
            distanceMeters: item.raw.distanceMeters,
            elevationGainMeters: item.profile.summary.totalElevationGainM,
            maxGradePct: item.maxGradePct,
            path: item.path,
            detailedPath: item.detailedPath,
            baselineDistanceMeters,
            roadQuality,
          },
          preferences,
        );

        const safetyScore = roadQuality
          ? this.safetyPolicy.evaluate(
              roadQuality,
              item.detailedPath,
              item.raw.distanceMeters,
              preferences.bikeType,
            ).safetyScore
          : undefined;

        return {
          raw: item.raw,
          profile: item.profile,
          cost,
          path: item.path,
          detailedPath: item.detailedPath,
          roadQuality,
          safetyScore,
        };
      }),
    );

    const restEvaluated: EvaluatedRoute[] = remaining.map((item) => ({
      raw: item.raw,
      profile: item.profile,
      cost: item.prelimCost,
      path: item.path,
      detailedPath: item.detailedPath,
      roadQuality: null,
    }));

    return [...enriched, ...restEvaluated];
  }

  /**
   * Distance-weighted linear interpolation for missing height samples.
   */
  private fillMissingHeights(
    heights: readonly (number | null)[],
    distances: readonly number[],
  ): number[] {
    const n = heights.length;
    const output = new Array<number>(n).fill(0);
    const validIndices: number[] = [];

    for (let i = 0; i < n; i++) {
      const h = heights[i];
      if (h !== null && h !== undefined && Number.isFinite(h)) {
        output[i] = h;
        validIndices.push(i);
      }
    }

    if (validIndices.length === 0) {
      return output;
    }

    const firstIdx = validIndices[0]!;
    for (let i = 0; i < firstIdx; i++) {
      output[i] = output[firstIdx]!;
    }

    for (let k = 0; k < validIndices.length - 1; k++) {
      const leftIdx = validIndices[k]!;
      const rightIdx = validIndices[k + 1]!;
      if (rightIdx - leftIdx <= 1) continue;

      const leftVal = output[leftIdx]!;
      const rightVal = output[rightIdx]!;
      const leftDist = distances[leftIdx] ?? leftIdx;
      const rightDist = distances[rightIdx] ?? rightIdx;
      const span = rightDist - leftDist;

      for (let i = leftIdx + 1; i < rightIdx; i++) {
        const curDist = distances[i] ?? i;
        const ratio =
          span > 0
            ? (curDist - leftDist) / span
            : (i - leftIdx) / (rightIdx - leftIdx);
        output[i] = leftVal + (rightVal - leftVal) * ratio;
      }
    }

    const lastIdx = validIndices[validIndices.length - 1]!;
    for (let i = lastIdx + 1; i < n; i++) {
      output[i] = output[lastIdx]!;
    }

    return output;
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
    const rq = evaluated.roadQuality;
    return {
      distance: Distance.fromMeters(evaluated.raw.distanceMeters),
      estimatedMovingTimeSeconds: Math.round(evaluated.raw.durationSeconds),
      elevation: evaluated.profile.summary,
      elevationSource: evaluated.profile.source,
      ...(rq
        ? {
            cyclewayRatioPct: Math.round(rq.bikeFriendlyRatio * 100),
            ...(evaluated.safetyScore !== undefined
              ? { safetyScore: evaluated.safetyScore }
              : {}),
            roadBreakdown: {
              dedicatedCyclewayPct: Math.round(rq.cyclewayRatio * 100),
              quietRoadPct: Math.round(
                (rq.quietRoadRatio + rq.residentialRatio) * 100,
              ),
              arterialRoadPct: Math.round(rq.arterialRatio * 100),
              stepsCount: rq.stepsCount,
            },
          }
        : {}),
    };
  }
}
