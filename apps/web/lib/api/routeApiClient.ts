import type {
  ElevationProfileRequest,
  ElevationProfileResponse,
  GenerateRouteRequest,
  GenerateRouteResponse,
  SpotsAlongRouteRequest,
  SpotsAlongRouteResponse,
} from '@pedalmap/shared';
import { APP_CONFIG } from '@/config/constants';

export interface IRouteApiClient {
  generateRoute(
    payload: GenerateRouteRequest,
    signal?: AbortSignal,
  ): Promise<GenerateRouteResponse>;
  fetchElevationProfile(
    payload: ElevationProfileRequest,
    signal?: AbortSignal,
  ): Promise<ElevationProfileResponse>;
  fetchSpotsAlongRoute(
    payload: SpotsAlongRouteRequest,
    signal?: AbortSignal,
  ): Promise<SpotsAlongRouteResponse>;
}

export class HttpRouteApiClient implements IRouteApiClient {
  constructor(private readonly baseUrl = APP_CONFIG.API.BASE_URL) {}

  async generateRoute(
    payload: GenerateRouteRequest,
    signal?: AbortSignal,
  ): Promise<GenerateRouteResponse> {
    return this.postJson<GenerateRouteResponse>(
      APP_CONFIG.API.ENDPOINTS.ROUTES,
      payload,
      signal,
    );
  }

  async fetchElevationProfile(
    payload: ElevationProfileRequest,
    signal?: AbortSignal,
  ): Promise<ElevationProfileResponse> {
    return this.postJson<ElevationProfileResponse>(
      APP_CONFIG.API.ENDPOINTS.ELEVATION_PROFILE,
      payload,
      signal,
    );
  }

  async fetchSpotsAlongRoute(
    payload: SpotsAlongRouteRequest,
    signal?: AbortSignal,
  ): Promise<SpotsAlongRouteResponse> {
    return this.postJson<SpotsAlongRouteResponse>(
      APP_CONFIG.API.ENDPOINTS.SPOTS_ALONG_ROUTE,
      payload,
      signal,
    );
  }

  private async postJson<TResponse>(
    endpoint: string,
    payload: unknown,
    signal?: AbortSignal,
  ): Promise<TResponse> {
    const response = await fetch(`${this.baseUrl}${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });

    if (!response.ok) {
      let message = `HTTP ${response.status}`;
      try {
        const errBody = await response.json();
        if (errBody?.error?.message) {
          message = errBody.error.message;
        }
      } catch {
        // Fallback to status text
      }
      throw new Error(message);
    }

    return (await response.json()) as TResponse;
  }
}

export const defaultRouteApiClient: IRouteApiClient = new HttpRouteApiClient();
