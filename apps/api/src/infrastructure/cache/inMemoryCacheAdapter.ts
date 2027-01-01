import {
  ElevationTileData,
  IElevationCachePort,
} from '../../domain/elevation/elevationPorts.js';
import { Spot } from '../../domain/spot/spot.js';
import { ISpotCachePort } from '../../domain/spot/spotPorts.js';

interface CacheEntry<T> {
  readonly value: T;
  readonly expiresAt: number;
}

export class InMemoryCacheAdapter
  implements IElevationCachePort, ISpotCachePort
{
  private readonly tiles = new Map<
    string,
    CacheEntry<ElevationTileData | null>
  >();
  private readonly spots = new Map<string, CacheEntry<Spot[]>>();

  constructor(private readonly maxEntries = 500) {}

  async getManyTiles(
    keys: readonly string[],
  ): Promise<Map<string, ElevationTileData | null>> {
    const now = Date.now();
    const result = new Map<string, ElevationTileData | null>();

    for (const key of keys) {
      const entry = this.tiles.get(key);
      if (entry && entry.expiresAt > now) {
        result.set(key, entry.value);
      } else if (entry) {
        this.tiles.delete(key);
      }
    }
    return result;
  }

  async setTile(
    key: string,
    tile: ElevationTileData | null,
    ttlSeconds: number,
  ): Promise<void> {
    this.evictIfNeeded(this.tiles);
    this.tiles.set(key, {
      value: tile,
      expiresAt: Date.now() + ttlSeconds * 1000,
    });
  }

  async getSpots(cacheKey: string): Promise<Spot[] | null> {
    const entry = this.spots.get(cacheKey);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      this.spots.delete(cacheKey);
      return null;
    }
    return entry.value;
  }

  async setSpots(
    cacheKey: string,
    spots: readonly Spot[],
    ttlSeconds: number,
  ): Promise<void> {
    this.evictIfNeeded(this.spots);
    this.spots.set(cacheKey, {
      value: [...spots],
      expiresAt: Date.now() + ttlSeconds * 1000,
    });
  }

  async checkHealth(): Promise<'in_memory'> {
    return 'in_memory';
  }

  private evictIfNeeded<T>(map: Map<string, CacheEntry<T>>): void {
    if (map.size >= this.maxEntries) {
      const oldestKey = map.keys().next().value;
      if (oldestKey !== undefined) {
        map.delete(oldestKey);
      }
    }
  }
}
