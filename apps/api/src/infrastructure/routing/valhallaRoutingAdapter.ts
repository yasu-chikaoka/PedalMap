import {
  IRoutingEnginePort,
  RawRouteResult,
  RoutingQuery,
} from '../../domain/routing/routingEnginePort.js';
import {
  BikeType,
  HillPreference,
} from '../../domain/routing/routePreferences.js';
import { Coordinate } from '../../domain/shared/coordinate.js';
import { ExternalServiceError } from '../../domain/shared/errors.js';
import { EncodedPolyline } from '../../domain/shared/polyline.js';

interface ValhallaLeg {
  shape: string;
  summary: {
    length: number; // km when units === 'kilometers'
    time: number; // seconds
  };
}

interface ValhallaTrip {
  legs: ValhallaLeg[];
  summary: {
    length: number;
    time: number;
  };
}

interface ValhallaRouteResponse {
  trip?: ValhallaTrip;
  alternates?: Array<{ trip?: ValhallaTrip }>;
}

interface ValhallaHeightResponse {
  height?: Array<number | null>;
}

const BIKE_COSTING_PRESETS: Record<
  BikeType,
  { bicycle_type: string; avoid_bad_surfaces: number; cycling_speed: number }
> = {
  road: { bicycle_type: 'Road', avoid_bad_surfaces: 0.85, cycling_speed: 25 },
  hybrid: {
    bicycle_type: 'Hybrid',
    avoid_bad_surfaces: 0.6,
    cycling_speed: 20,
  },
  cross: { bicycle_type: 'Cross', avoid_bad_surfaces: 0.2, cycling_speed: 22 },
  mountain: {
    bicycle_type: 'Mountain',
    avoid_bad_surfaces: 0.0,
    cycling_speed: 18,
  },
};

const HILL_USE_FACTORS: Record<HillPreference, number> = {
  flat: 0.05,
  balanced: 0.35,
  hilly: 1.0,
};

export class ValhallaRoutingAdapter implements IRoutingEnginePort {
  private readonly baseUrl: string;

  constructor(
    baseUrl: string,
    private readonly timeoutMs = 8000,
    private readonly fetchFn: typeof fetch = fetch,
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  async computeRoute(
    query: RoutingQuery,
    signal?: AbortSignal,
  ): Promise<RawRouteResult[]> {
    const bikePreset = BIKE_COSTING_PRESETS[query.bikeType];
    const useHills = HILL_USE_FACTORS[query.hillPreference];

    const locations = [
      { lat: query.start.lat, lon: query.start.lon, type: 'break' },
      ...query.waypoints.map((wp) => ({
        lat: wp.lat,
        lon: wp.lon,
        type: 'through',
      })),
      { lat: query.end.lat, lon: query.end.lon, type: 'break' },
    ];

    const body: Record<string, unknown> = {
      locations,
      costing: 'bicycle',
      costing_options: {
        bicycle: {
          ...bikePreset,
          use_hills: useHills,
          use_roads: 0.3,
        },
      },
      units: 'kilometers',
      shape_format: 'polyline6',
    };

    if (query.alternates && query.alternates > 0) {
      body.alternates = query.alternates;
    }

    const response = await this.requestJson<ValhallaRouteResponse>(
      '/route',
      body,
      signal,
    );

    const results: RawRouteResult[] = [];
    if (response.trip) {
      const primary = this.parseTrip(response.trip);
      if (primary) results.push(primary);
    }

    if (Array.isArray(response.alternates)) {
      for (const alt of response.alternates) {
        if (alt.trip) {
          const parsed = this.parseTrip(alt.trip);
          if (parsed) results.push(parsed);
        }
      }
    }

    return results;
  }

  async sampleHeights(
    coords: readonly Coordinate[],
    signal?: AbortSignal,
  ): Promise<Array<number | null>> {
    if (coords.length === 0) {
      return [];
    }

    const body = {
      shape: coords.map((c) => ({ lat: c.lat, lon: c.lon })),
    };

    const response = await this.requestJson<ValhallaHeightResponse>(
      '/height',
      body,
      signal,
    );

    if (!Array.isArray(response.height)) {
      return coords.map(() => null);
    }

    return response.height.map((h) =>
      typeof h === 'number' && Number.isFinite(h) ? h : null,
    );
  }

  async checkHealth(signal?: AbortSignal): Promise<boolean> {
    try {
      const mergedSignal = this.mergeTimeoutSignal(signal, 2500);
      const res = await this.fetchFn(`${this.baseUrl}/status`, {
        method: 'GET',
        signal: mergedSignal,
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  private parseTrip(trip: ValhallaTrip): RawRouteResult | null {
    if (!trip.legs || trip.legs.length === 0) {
      return null;
    }

    // Merge multi-leg shapes cleanly if multiple break legs exist
    let combinedPolyline: EncodedPolyline;
    if (trip.legs.length === 1) {
      combinedPolyline = EncodedPolyline.fromPrecision6(trip.legs[0]!.shape);
    } else {
      const mergedCoords: Coordinate[] = [];
      for (const leg of trip.legs) {
        const legCoords = EncodedPolyline.fromPrecision6(leg.shape).decode();
        if (mergedCoords.length > 0 && legCoords.length > 0) {
          mergedCoords.push(...legCoords.slice(1));
        } else {
          mergedCoords.push(...legCoords);
        }
      }
      combinedPolyline = EncodedPolyline.encode(mergedCoords, 6);
    }

    return {
      distanceMeters: Math.round(trip.summary.length * 1000),
      durationSeconds: Math.round(trip.summary.time),
      polyline: combinedPolyline,
    };
  }

  private async requestJson<T>(
    path: string,
    payload: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    const mergedSignal = this.mergeTimeoutSignal(signal, this.timeoutMs);
    let response: Response;
    try {
      response = await this.fetchFn(`${this.baseUrl}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: mergedSignal,
      });
    } catch (error) {
      throw new ExternalServiceError(
        'Valhalla',
        error instanceof Error ? error.message : 'Request failed',
      );
    }

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw new ExternalServiceError(
        'Valhalla',
        `HTTP ${response.status}: ${errText.slice(0, 200)}`,
      );
    }

    return (await response.json()) as T;
  }

  private mergeTimeoutSignal(
    externalSignal: AbortSignal | undefined,
    timeoutMs: number,
  ): AbortSignal {
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    if (!externalSignal) {
      return timeoutSignal;
    }
    return AbortSignal.any([externalSignal, timeoutSignal]);
  }
}
