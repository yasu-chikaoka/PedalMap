import { deflateRawSync, inflateRawSync } from 'node:zlib';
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

const TILE_KEY_PREFIX = 'pedalmap:elev:v3:';
const TILE_GRID_SIZE = 256 * 256;
const TAG_MISSING = 0;
const TAG_DEM5A = 1;
const TAG_DEM10B = 2;

export function encodeTileBinary(tile: ElevationTileData | null): Buffer {
  if (tile === null) {
    return Buffer.from([TAG_MISSING]);
  }
  const tag = tile.source === 'gsi_dem5a' ? TAG_DEM5A : TAG_DEM10B;
  const floats = new Float32Array(TILE_GRID_SIZE);
  for (let i = 0; i < TILE_GRID_SIZE; i++) {
    const v = tile.values[i];
    floats[i] = v === null || v === undefined ? Number.NaN : v;
  }
  const rawBuf = Buffer.from(
    floats.buffer,
    floats.byteOffset,
    floats.byteLength,
  );
  const compressed = deflateRawSync(rawBuf, { level: 3 });
  return Buffer.concat([Buffer.from([tag]), compressed]);
}

export function decodeTileBinary(
  buf: Buffer,
): ElevationTileData | null | undefined {
  if (buf.length === 0) {
    return undefined;
  }
  const tag = buf[0]!;
  if (tag === TAG_MISSING) {
    return null;
  }
  if (tag !== TAG_DEM5A && tag !== TAG_DEM10B) {
    return undefined;
  }
  const inflated = inflateRawSync(buf.subarray(1));
  if (inflated.byteLength !== TILE_GRID_SIZE * 4) {
    return undefined;
  }
  // Ensure 4-byte alignment before constructing a Float32Array view
  const aligned =
    inflated.byteOffset % 4 === 0 ? inflated : Buffer.from(inflated);
  const view = new Float32Array(
    aligned.buffer,
    aligned.byteOffset,
    TILE_GRID_SIZE,
  );
  const values: Array<number | null> = new Array<number | null>(TILE_GRID_SIZE);
  for (let i = 0; i < TILE_GRID_SIZE; i++) {
    const v = view[i]!;
    values[i] = Number.isNaN(v) ? null : Math.round(v * 100) / 100;
  }
  return {
    source: tag === TAG_DEM5A ? 'gsi_dem5a' : 'gsi_dem10b',
    values,
  };
}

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
  ): Promise<Map<string, ElevationTileData | null>> {
    const result = new Map<string, ElevationTileData | null>();
    if (keys.length === 0) {
      return result;
    }

    try {
      const prefixed = keys.map((k) => `${TILE_KEY_PREFIX}${k}`);
      const rawValues = await this.client.mgetBuffer(...prefixed);
      rawValues.forEach((raw, idx) => {
        if (!raw) return;
        try {
          const decoded = decodeTileBinary(raw);
          if (decoded !== undefined) {
            result.set(keys[idx]!, decoded);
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
    tile: ElevationTileData | null,
    ttlSeconds: number,
  ): Promise<void> {
    try {
      const payload = encodeTileBinary(tile);
      await this.client.set(
        `${TILE_KEY_PREFIX}${key}`,
        payload,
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
