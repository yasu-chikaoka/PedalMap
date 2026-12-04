export interface ElevationNoiseFilterOptions {
  readonly movingAverageWindow?: number;
  readonly hysteresisMeters?: number;
}

export interface FilteredElevationMetrics {
  readonly smoothedElevations: number[];
  readonly totalGainM: number;
  readonly totalLossM: number;
  readonly maxElevationM: number;
  readonly minElevationM: number;
}

/**
 * Removes micro-oscillations from DEM data (bridges, cliff edges, GPS jitter)
 * using centered moving average + hysteresis threshold accumulation.
 */
export class ElevationNoiseFilter {
  private readonly windowSize: number;
  private readonly hysteresisM: number;

  constructor(options: ElevationNoiseFilterOptions = {}) {
    this.windowSize = Math.max(1, options.movingAverageWindow ?? 3);
    this.hysteresisM = Math.max(0, options.hysteresisMeters ?? 2.5);
  }

  filterAndAccumulate(
    rawElevations: readonly number[],
  ): FilteredElevationMetrics {
    if (rawElevations.length === 0) {
      return {
        smoothedElevations: [],
        totalGainM: 0,
        totalLossM: 0,
        maxElevationM: 0,
        minElevationM: 0,
      };
    }

    const smoothed = this.applyMovingAverage(rawElevations);
    let totalGain = 0;
    let totalLoss = 0;
    let maxElev = smoothed[0]!;
    let minElev = smoothed[0]!;

    // Reference anchor for hysteresis accumulation
    let anchor = smoothed[0]!;
    for (let i = 1; i < smoothed.length; i++) {
      const current = smoothed[i]!;
      if (current > maxElev) maxElev = current;
      if (current < minElev) minElev = current;

      const diff = current - anchor;
      if (diff >= this.hysteresisM) {
        totalGain += diff;
        anchor = current;
      } else if (diff <= -this.hysteresisM) {
        totalLoss += -diff;
        anchor = current;
      }
    }

    return {
      smoothedElevations: smoothed,
      totalGainM: Math.round(totalGain),
      totalLossM: Math.round(totalLoss),
      maxElevationM: Number(maxElev.toFixed(1)),
      minElevationM: Number(minElev.toFixed(1)),
    };
  }

  private applyMovingAverage(values: readonly number[]): number[] {
    if (this.windowSize <= 1 || values.length <= 2) {
      return [...values];
    }

    const half = Math.floor(this.windowSize / 2);
    return values.map((val, index) => {
      // Preserve exact start and end point elevations
      if (index === 0 || index === values.length - 1) {
        return val;
      }
      const start = Math.max(0, index - half);
      const end = Math.min(values.length - 1, index + half);
      let sum = 0;
      let count = 0;
      for (let j = start; j <= end; j++) {
        sum += values[j]!;
        count++;
      }
      return sum / count;
    });
  }
}
