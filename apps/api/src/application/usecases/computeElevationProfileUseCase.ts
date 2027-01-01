import { ElevationNoiseFilter } from '../../domain/elevation/elevationNoiseFilter.js';
import {
  ElevationTileData,
  IElevationCachePort,
  IElevationTileSourcePort,
} from '../../domain/elevation/elevationPorts.js';
import {
  ElevationProfile,
  ElevationSource,
} from '../../domain/elevation/elevationProfile.js';
import { PathResampler } from '../../domain/elevation/pathResampler.js';
import { TileCoordinate } from '../../domain/elevation/tileCoordinate.js';
import { IRoutingEnginePort } from '../../domain/routing/routingEnginePort.js';
import { EncodedPolyline } from '../../domain/shared/polyline.js';

export interface ComputeElevationProfileCommand {
  readonly polyline5: EncodedPolyline;
  readonly sampleIntervalM: number;
}

const NEGATIVE_CACHE_MAX_TTL_SECONDS = 3600;
const TRANSIENT_FALLBACK_CACHE_TTL_SECONDS = 300;

export class ComputeElevationProfileUseCase {
  private readonly inFlightTiles = new Map<
    string,
    Promise<ElevationTileData | null>
  >();

  constructor(
    private readonly tileSource: IElevationTileSourcePort,
    private readonly tileCache: IElevationCachePort,
    private readonly fallbackRoutingEngine: IRoutingEnginePort,
    private readonly cacheTtlSeconds: number,
    private readonly maxConcurrency = 5,
    private readonly pathResampler = new PathResampler(),
    private readonly noiseFilter = new ElevationNoiseFilter(),
  ) {}

  async execute(
    command: ComputeElevationProfileCommand,
    signal?: AbortSignal,
  ): Promise<ElevationProfile> {
    const decoded = command.polyline5.decode();
    const resampled = this.pathResampler.resample(
      decoded,
      command.sampleIntervalM,
      500,
    );

    if (resampled.length === 0) {
      return ElevationProfile.fromRawSamples('valhalla', [], []);
    }

    const distancesM = resampled.map((p) => p.distanceFromStartM);
    const tileCoords = resampled.map((p) =>
      TileCoordinate.fromCoordinate(p.coordinate, 15),
    );

    // 1. Deduplicate zoom-15 tiles
    const uniqueTiles = new Map<string, TileCoordinate>();
    for (const tc of tileCoords) {
      if (!uniqueTiles.has(tc.tileKey)) {
        uniqueTiles.set(tc.tileKey, tc);
      }
    }

    const allKeys = [...uniqueTiles.keys()];

    // 2. Bulk read from cache (fault-tolerant; null value = negative cache hit)
    const tileMap = await this.tileCache
      .getManyTiles(allKeys)
      .catch(() => new Map<string, ElevationTileData | null>());

    // 3. Fetch missing tiles with bounded concurrency + Singleflight deduplication
    const missingCoords = allKeys
      .filter((key) => !tileMap.has(key))
      .map((key) => uniqueTiles.get(key)!);

    if (missingCoords.length > 0) {
      await this.fetchWithConcurrency(missingCoords, tileMap, signal);
    }

    // 4. Resolve pixel elevations
    let dem5aHits = 0;
    let dem10bHits = 0;
    const resolved: Array<number | null> = tileCoords.map((tc) => {
      const tile = tileMap.get(tc.tileKey);
      if (!tile) {
        return null;
      }
      const value = tile.values[tc.pixelIndex] ?? null;
      if (value !== null) {
        if (tile.source === 'gsi_dem5a') dem5aHits++;
        else dem10bHits++;
      }
      return value;
    });

    const validCount = resolved.filter((v) => v !== null).length;

    // 5. Fallback to pure Valhalla /height when GSI coverage is insufficient (< 50%)
    // Avoid mixing GSI and Valhalla datums across a seam to prevent artificial elevation steps.
    if (validCount < Math.ceil(resampled.length * 0.5)) {
      const coords = resampled.map((p) => p.coordinate);
      const fallbackHeights = await this.fallbackRoutingEngine
        .sampleHeights(coords, signal)
        .catch(() => coords.map(() => null));
      const filled = this.interpolateMissing(fallbackHeights, distancesM);
      return ElevationProfile.fromRawSamples(
        'valhalla',
        distancesM,
        filled,
        this.noiseFilter,
      );
    }

    const source: ElevationSource =
      dem5aHits >= dem10bHits ? 'gsi_dem5a' : 'gsi_dem10b';
    const filledElevations = this.interpolateMissing(resolved, distancesM);

    return ElevationProfile.fromRawSamples(
      source,
      distancesM,
      filledElevations,
      this.noiseFilter,
    );
  }

  private async fetchWithConcurrency(
    coords: readonly TileCoordinate[],
    tileMap: Map<string, ElevationTileData | null>,
    signal?: AbortSignal,
  ): Promise<void> {
    let cursor = 0;

    const worker = async () => {
      while (cursor < coords.length) {
        if (signal?.aborted) {
          return;
        }
        const index = cursor++;
        const tc = coords[index]!;
        const tile = await this.fetchTileSingleflight(tc, signal);
        if (tile !== undefined) {
          tileMap.set(tc.tileKey, tile);
        }
      }
    };

    const workerCount = Math.min(this.maxConcurrency, coords.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
  }

  /**
   * Deduplicates concurrent upstream GSI fetches for the same tile key.
   * Returns:
   * - `ElevationTileData`: fetched tile (cached with full TTL)
   * - `null`: confirmed missing/404 tile (negative-cached with shorter TTL)
   * - `undefined`: transient upstream failure or caller abort (NOT cached)
   */
  private async fetchTileSingleflight(
    tc: TileCoordinate,
    signal?: AbortSignal,
  ): Promise<ElevationTileData | null | undefined> {
    const key = tc.tileKey;
    let sharedPromise = this.inFlightTiles.get(key);

    if (!sharedPromise) {
      sharedPromise = this.tileSource
        .fetchTile(tc.z, tc.x, tc.y)
        .then(async (tile) => {
          const ttl = !tile
            ? Math.min(this.cacheTtlSeconds, NEGATIVE_CACHE_MAX_TTL_SECONDS)
            : tile.isTransientFallback
              ? Math.min(
                  this.cacheTtlSeconds,
                  TRANSIENT_FALLBACK_CACHE_TTL_SECONDS,
                )
              : this.cacheTtlSeconds;
          await this.tileCache.setTile(key, tile, ttl).catch(() => undefined);
          return tile;
        })
        .finally(() => {
          this.inFlightTiles.delete(key);
        });
      this.inFlightTiles.set(key, sharedPromise);
    }

    try {
      return await this.raceWithAbort(sharedPromise, signal);
    } catch {
      return undefined;
    }
  }

  private raceWithAbort<T>(
    promise: Promise<T>,
    signal?: AbortSignal,
  ): Promise<T | undefined> {
    if (!signal) {
      return promise;
    }
    if (signal.aborted) {
      return Promise.resolve(undefined);
    }
    return new Promise<T | undefined>((resolve, reject) => {
      const onAbort = () => resolve(undefined);
      signal.addEventListener('abort', onAbort, { once: true });
      promise.then(
        (val) => {
          signal.removeEventListener('abort', onAbort);
          resolve(val);
        },
        (err) => {
          signal.removeEventListener('abort', onAbort);
          reject(err);
        },
      );
    });
  }

  /**
   * Distance-weighted linear interpolation for missing elevation gaps
   * (e.g. bridges/water cells), falling back to edge values at boundaries.
   */
  private interpolateMissing(
    values: readonly (number | null)[],
    distancesM: readonly number[],
  ): number[] {
    const n = values.length;
    const output = new Array<number>(n).fill(0);

    const validIndices: number[] = [];
    for (let i = 0; i < n; i++) {
      const v = values[i];
      if (v !== null && v !== undefined && Number.isFinite(v)) {
        output[i] = v;
        validIndices.push(i);
      }
    }

    if (validIndices.length === 0) {
      return output;
    }

    // Fill leading gap with first valid value
    const firstValidIdx = validIndices[0]!;
    for (let i = 0; i < firstValidIdx; i++) {
      output[i] = output[firstValidIdx]!;
    }

    // Linearly interpolate interior gaps weighted by cumulative distance
    for (let k = 0; k < validIndices.length - 1; k++) {
      const leftIdx = validIndices[k]!;
      const rightIdx = validIndices[k + 1]!;
      if (rightIdx - leftIdx <= 1) {
        continue;
      }

      const leftVal = output[leftIdx]!;
      const rightVal = output[rightIdx]!;
      const leftDist = distancesM[leftIdx] ?? leftIdx;
      const rightDist = distancesM[rightIdx] ?? rightIdx;
      const spanDist = rightDist - leftDist;

      for (let i = leftIdx + 1; i < rightIdx; i++) {
        const curDist = distancesM[i] ?? i;
        const ratio =
          spanDist > 0
            ? (curDist - leftDist) / spanDist
            : (i - leftIdx) / (rightIdx - leftIdx);
        output[i] = leftVal + (rightVal - leftVal) * ratio;
      }
    }

    // Fill trailing gap with last valid value
    const lastValidIdx = validIndices[validIndices.length - 1]!;
    for (let i = lastValidIdx + 1; i < n; i++) {
      output[i] = output[lastValidIdx]!;
    }

    return output;
  }
}
