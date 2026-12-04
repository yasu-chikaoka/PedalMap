import { Redis } from 'ioredis';
import {
  ElevationTileData,
  IElevationCachePort,
} from '../../domain/elevation/elevationPorts.js';
import { Coordinate } from '../../domain/shared/coordinate.js';
import { Spot } from '../../domain/spot/spot.js';
import { ISpotCachePort } from '../../domain/spot/spotPorts.js';

interface SerializedSpot {
  id: string;
  name: string;
  category: Spot['category'];
  rating: number;
  userRatingCount: number;
  location: { lat: number; lon: number };
  distanceFromStartM: number;
  detourDistanceM: number;
  openNow: boolean | null;
  googleMapsUri?: string;
}

const TILE_KEY_PREFIX = 'pedalmap:elev:v2:';

export class RedisCacheAdapter implements IElevationCachePort, ISpotCachePort {
  private readonly client: Redis;

  constructor(redisUrl: string) {
    this.client = new Redis(redisUrl, {
      maxRetriesPerRequest: 1,
      connectTimeout: 2000,
      enableOfflineQueue: false,
      retryStrategy: (times) => Math.min(times * 500, 5000),
    });
    // Prevent unhandled error event crashes when Redis is temporarily down
    this.client.on('error', () => undefined);
  }

  async getManyTiles(
    keys: readonly string[],
  ): Promise<Map<string, ElevationTileData>> {
    const result = new Map<string, ElevationTileData>();
    if (keys.length === 0) {
      return result;
    }

    try {
      const prefixed = keys.map((k) => `${TILE_KEY_PREFIX}${k}`);
      const rawValues = await this.client.mget(...prefixed);
      rawValues.forEach((raw, idx) => {
        if (!raw) return;
        try {
          const parsed = JSON.parse(raw) as ElevationTileData;
          if (parsed && Array.isArray(parsed.values)) {
            result.set(keys[idx]!, parsed);
          }
        } catch {
          // Ignore malformed cache entry
        }
      });
    } catch {
      // Fault-tolerant: return empty on Redis error
    }

    return result;
  }

  async setTile(
    key: string,
    tile: ElevationTileData,
    ttlSeconds: number,
  ): Promise<void> {
    try {
      await this.client.set(
        `${TILE_KEY_PREFIX}${key}`,
        JSON.stringify(tile),
        'EX',
        ttlSeconds,
      );
    } catch {
      // Fault-tolerant: ignore write errors
    }
  }

  async getSpots(cacheKey: string): Promise<Spot[] | null> {
    try {
      const raw = await this.client.get(cacheKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as SerializedSpot[];
      return parsed.map((item) => ({
        ...item,
        location: Coordinate.create(item.location.lat, item.location.lon),
      }));
    } catch {
      return null;
    }
  }

  async setSpots(
    cacheKey: string,
    spots: readonly Spot[],
    ttlSeconds: number,
  ): Promise<void> {
    try {
      const serialized: SerializedSpot[] = spots.map((s) => ({
        id: s.id,
        name: s.name,
        category: s.category,
        rating: s.rating,
        userRatingCount: s.userRatingCount,
        location: { lat: s.location.lat, lon: s.location.lon },
        distanceFromStartM: s.distanceFromStartM,
        detourDistanceM: s.detourDistanceM,
        openNow: s.openNow,
        ...(s.googleMapsUri ? { googleMapsUri: s.googleMapsUri } : {}),
      }));
      await this.client.set(
        cacheKey,
        JSON.stringify(serialized),
        'EX',
        ttlSeconds,
      );
    } catch {
      // Fault-tolerant
    }
  }

  async checkHealth(): Promise<'ok' | 'unreachable'> {
    try {
      const pong = await this.client.ping();
      return pong === 'PONG' ? 'ok' : 'unreachable';
    } catch {
      return 'unreachable';
    }
  }

  async close(): Promise<void> {
    await this.client.quit().catch(() => undefined);
  }
}
