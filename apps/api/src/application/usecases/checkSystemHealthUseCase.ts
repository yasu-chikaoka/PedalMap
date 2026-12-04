import { IElevationCachePort } from '../../domain/elevation/elevationPorts.js';
import { IRoutingEnginePort } from '../../domain/routing/routingEnginePort.js';
import { ISpotSearchPort } from '../../domain/spot/spotPorts.js';

export interface SystemHealthStatus {
  readonly status: 'ok' | 'degraded';
  readonly valhalla: 'ok' | 'unreachable';
  readonly redis: 'ok' | 'unreachable' | 'in_memory';
  readonly spotProvider: 'mock' | 'google';
  readonly timestamp: string;
}

export class CheckSystemHealthUseCase {
  constructor(
    private readonly routingEngine: IRoutingEnginePort,
    private readonly cachePort: IElevationCachePort,
    private readonly spotSearchPort: ISpotSearchPort,
  ) {}

  async execute(signal?: AbortSignal): Promise<SystemHealthStatus> {
    const [valhallaOk, redisStatus] = await Promise.all([
      this.routingEngine.checkHealth(signal).catch(() => false),
      this.cachePort.checkHealth().catch(() => 'unreachable' as const),
    ]);

    return {
      status: valhallaOk ? 'ok' : 'degraded',
      valhalla: valhallaOk ? 'ok' : 'unreachable',
      redis: redisStatus,
      spotProvider: this.spotSearchPort.providerName,
      timestamp: new Date().toISOString(),
    };
  }
}
