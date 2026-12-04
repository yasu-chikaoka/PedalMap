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

export class ComputeElevationProfileUseCase {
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

    // 2. Bulk read from cache (fault-tolerant)
    const tileMap = await this.tileCache
      .getManyTiles(allKeys)
      .catch(() => new Map<string, ElevationTileData>());

    // 3. Fetch missing tiles with bounded concurrency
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

    // 5. Fallback to Valhalla /height if GSI coverage is insufficient (< 50%)
    if (validCount < Math.ceil(resampled.length * 0.5)) {
      const coords = resampled.map((p) => p.coordinate);
      const fallbackHeights = await this.fallbackRoutingEngine
        .sampleHeights(coords, signal)
        .catch(() => coords.map(() => 0));
      const filled = this.interpolateMissing(fallbackHeights);
      return ElevationProfile.fromRawSamples(
        'valhalla',
        distancesM,
        filled,
        this.noiseFilter,
      );
    }

    const source: ElevationSource =
      dem5aHits >= dem10bHits ? 'gsi_dem5a' : 'gsi_dem10b';
    const filledElevations = this.interpolateMissing(resolved);

    return ElevationProfile.fromRawSamples(
      source,
      distancesM,
      filledElevations,
      this.noiseFilter,
    );
  }

  private async fetchWithConcurrency(
    coords: readonly TileCoordinate[],
    tileMap: Map<string, ElevationTileData>,
    signal?: AbortSignal,
  ): Promise<void> {
    let cursor = 0;

    const worker = async () => {
      while (cursor < coords.length) {
        const index = cursor++;
        const tc = coords[index]!;
        const tile = await this.tileSource
          .fetchTile(tc.z, tc.x, tc.y, signal)
          .catch(() => null);
        if (tile) {
          tileMap.set(tc.tileKey, tile);
          await this.tileCache
            .setTile(tc.tileKey, tile, this.cacheTtlSeconds)
            .catch(() => undefined);
        }
      }
    };

    const workerCount = Math.min(this.maxConcurrency, coords.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
  }

  private interpolateMissing(values: readonly (number | null)[]): number[] {
    const firstValid = values.find((v): v is number => v !== null) ?? 0;
    const output: number[] = [];
    let lastValid = firstValid;

    for (let i = 0; i < values.length; i++) {
      const current = values[i];
      if (
        current !== null &&
        current !== undefined &&
        Number.isFinite(current)
      ) {
        lastValid = current;
        output.push(current);
      } else {
        output.push(lastValid);
      }
    }
    return output;
  }
}
