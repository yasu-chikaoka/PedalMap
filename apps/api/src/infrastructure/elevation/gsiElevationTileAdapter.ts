import {
  ElevationTileData,
  IElevationTileSourcePort,
} from '../../domain/elevation/elevationPorts.js';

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

    // Prefer 5m LiDAR mesh (DEM5A); fallback to 10m mesh (DEM10B)
    const dem5a = await this.tryFetchCsv(
      `/xyz/dem5a/${tilePath}`,
      'gsi_dem5a',
      signal,
    );
    if (dem5a) {
      return dem5a;
    }

    return this.tryFetchCsv(`/xyz/dem/${tilePath}`, 'gsi_dem10b', signal);
  }

  private async tryFetchCsv(
    path: string,
    source: ElevationTileData['source'],
    signal?: AbortSignal,
  ): Promise<ElevationTileData | null> {
    try {
      const timeoutSignal = AbortSignal.timeout(this.timeoutMs);
      const mergedSignal = signal
        ? AbortSignal.any([signal, timeoutSignal])
        : timeoutSignal;

      const res = await this.fetchFn(`${this.baseUrl}${path}`, {
        method: 'GET',
        signal: mergedSignal,
      });

      if (!res.ok) {
        return null;
      }

      const text = await res.text();
      return this.parseGsiCsv(text, source);
    } catch {
      return null;
    }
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
