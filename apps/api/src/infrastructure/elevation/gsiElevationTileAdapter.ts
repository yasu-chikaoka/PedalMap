import {
  ElevationTileData,
  IElevationTileSourcePort,
} from '../../domain/elevation/elevationPorts.js';
import { ExternalServiceError } from '../../domain/shared/errors.js';

export class GsiElevationTileAdapter implements IElevationTileSourcePort {
  private readonly baseUrl: string;

  constructor(
    baseUrl = 'https://cyberjapandata.gsi.go.jp',
    private readonly timeoutMs = 4000,
    private readonly fetchFn: typeof fetch = fetch,
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  async fetchTile(
    z: number,
    x: number,
    y: number,
    signal?: AbortSignal,
  ): Promise<ElevationTileData | null> {
    const tilePath = `${z}/${x}/${y}.txt`;

    // Prefer 5m LiDAR mesh (DEM5A); fallback to 10m mesh (DEM10B) on 404 or transient error
    let dem5aTransientError: unknown = null;
    try {
      const dem5a = await this.tryFetchCsv(
        `/xyz/dem5a/${tilePath}`,
        'gsi_dem5a',
        signal,
      );
      if (dem5a) {
        return dem5a;
      }
    } catch (err) {
      dem5aTransientError = err;
    }

    const dem10b = await this.tryFetchCsv(
      `/xyz/dem/${tilePath}`,
      'gsi_dem10b',
      signal,
    );
    if (dem10b) {
      return dem5aTransientError
        ? { ...dem10b, isTransientFallback: true }
        : dem10b;
    }

    if (dem5aTransientError) {
      throw dem5aTransientError;
    }
    return null;
  }

  private async tryFetchCsv(
    path: string,
    source: ElevationTileData['source'],
    signal?: AbortSignal,
  ): Promise<ElevationTileData | null> {
    const timeoutSignal = AbortSignal.timeout(this.timeoutMs);
    const mergedSignal = signal
      ? AbortSignal.any([signal, timeoutSignal])
      : timeoutSignal;

    let res: Response;
    try {
      res = await this.fetchFn(`${this.baseUrl}${path}`, {
        method: 'GET',
        signal: mergedSignal,
      });
    } catch (err) {
      throw new ExternalServiceError(
        'GSI',
        err instanceof Error ? err.message : 'Request failed',
      );
    }

    if (res.status === 404) {
      return null;
    }

    if (!res.ok) {
      throw new ExternalServiceError('GSI', `HTTP ${res.status}`);
    }

    const text = await res.text();
    return this.parseGsiCsv(text, source);
  }

  parseGsiCsv(
    csvText: string,
    source: ElevationTileData['source'],
  ): ElevationTileData | null {
    const lines = csvText.trim().split(/\r?\n/);
    if (lines.length === 0) {
      return null;
    }

    const values: Array<number | null> = new Array<number | null>(
      256 * 256,
    ).fill(null);
    let parsedCount = 0;

    for (let row = 0; row < Math.min(256, lines.length); row++) {
      const cells = lines[row]!.split(',');
      for (let col = 0; col < Math.min(256, cells.length); col++) {
        const raw = cells[col]?.trim();
        if (!raw || raw === 'e') {
          continue;
        }
        const num = Number(raw);
        if (Number.isFinite(num)) {
          values[row * 256 + col] = num;
          parsedCount++;
        }
      }
    }

    return parsedCount > 0 ? { source, values } : null;
  }
}
