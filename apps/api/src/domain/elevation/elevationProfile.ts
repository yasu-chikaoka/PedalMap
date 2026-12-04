import { ElevationNoiseFilter } from './elevationNoiseFilter.js';

export type ElevationSource = 'valhalla' | 'gsi_dem5a' | 'gsi_dem10b';

export interface ElevationSample {
  readonly distanceM: number;
  readonly elevationM: number;
  readonly gradePct: number;
}

export interface ElevationSummary {
  readonly totalElevationGainM: number;
  readonly totalElevationLossM: number;
  readonly maxElevationM: number;
  readonly minElevationM: number;
}

export class ElevationProfile {
  private constructor(
    public readonly source: ElevationSource,
    public readonly summary: ElevationSummary,
    public readonly samples: readonly ElevationSample[],
  ) {}

  static fromRawSamples(
    source: ElevationSource,
    distancesM: readonly number[],
    rawElevationsM: readonly number[],
    filter = new ElevationNoiseFilter(),
  ): ElevationProfile {
    if (distancesM.length === 0 || rawElevationsM.length === 0) {
      return new ElevationProfile(
        source,
        {
          totalElevationGainM: 0,
          totalElevationLossM: 0,
          maxElevationM: 0,
          minElevationM: 0,
        },
        [],
      );
    }

    const len = Math.min(distancesM.length, rawElevationsM.length);
    const alignedDistances = distancesM.slice(0, len);
    const alignedElevations = rawElevationsM.slice(0, len);
    const metrics = filter.filterAndAccumulate(alignedElevations);

    const samples: ElevationSample[] = metrics.smoothedElevations.map(
      (elev, i) => {
        let gradePct = 0;
        if (i > 0) {
          const dDist = alignedDistances[i]! - alignedDistances[i - 1]!;
          const dElev = elev - metrics.smoothedElevations[i - 1]!;
          if (dDist > 1) {
            gradePct = Number(((dElev / dDist) * 100).toFixed(1));
          }
        }
        return {
          distanceM: Math.round(alignedDistances[i]!),
          elevationM: Number(elev.toFixed(1)),
          gradePct,
        };
      },
    );

    return new ElevationProfile(
      source,
      {
        totalElevationGainM: metrics.totalGainM,
        totalElevationLossM: metrics.totalLossM,
        maxElevationM: metrics.maxElevationM,
        minElevationM: metrics.minElevationM,
      },
      samples,
    );
  }
}
