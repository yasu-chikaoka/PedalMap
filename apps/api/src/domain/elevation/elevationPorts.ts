import { ElevationSource } from './elevationProfile.js';

export interface ElevationTileData {
  readonly source: Extract<ElevationSource, 'gsi_dem5a' | 'gsi_dem10b'>;
  /** 256x256 flattened grid; null indicates missing/water cell */
  readonly values: readonly (number | null)[];
  /**
   * True when DEM10B was returned only because DEM5A failed with a transient
   * upstream error (5xx/timeout) rather than a confirmed 404. Callers should
   * cache such tiles only with a short TTL so 5m DEM recovers quickly.
   */
  readonly isTransientFallback?: boolean;
}

export interface IElevationTileSourcePort {
  fetchTile(
    z: number,
    x: number,
    y: number,
    signal?: AbortSignal,
  ): Promise<ElevationTileData | null>;
}

export interface IElevationCachePort {
  /**
   * Returns a map of cache hits:
   * - `ElevationTileData`: cached tile
   * - `null`: negative-cached (confirmed unavailable tile)
   * - absent key: cache miss
   */
  getManyTiles(
    keys: readonly string[],
  ): Promise<Map<string, ElevationTileData | null>>;
  setTile(
    key: string,
    tile: ElevationTileData | null,
    ttlSeconds: number,
  ): Promise<void>;
  checkHealth(): Promise<'ok' | 'unreachable' | 'in_memory'>;
}
