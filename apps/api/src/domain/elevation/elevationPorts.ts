import { ElevationSource } from './elevationProfile.js';

export interface ElevationTileData {
  readonly source: Extract<ElevationSource, 'gsi_dem5a' | 'gsi_dem10b'>;
  /** 256x256 flattened grid; null indicates missing/water cell */
  readonly values: readonly (number | null)[];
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
  getManyTiles(
    keys: readonly string[],
  ): Promise<Map<string, ElevationTileData>>;
  setTile(
    key: string,
    tile: ElevationTileData,
    ttlSeconds: number,
  ): Promise<void>;
  checkHealth(): Promise<'ok' | 'unreachable' | 'in_memory'>;
}
