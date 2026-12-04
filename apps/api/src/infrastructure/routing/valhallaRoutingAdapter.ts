import {
  IRoutingEnginePort,
  RawRouteResult,
  RoadQualityMetrics,
  RoutingQuery,
} from '../../domain/routing/routingEnginePort.js';
import {
  BikeType,
  HillPreference,
  RoadPreference,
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

interface ValhallaTraceEdge {
  use?: string;
  cycle_lane?: string;
  bicycle_network?: number;
  length?: number;
  road_class?: string;
  speed_limit?: number;
  lane_count?: number;
  shoulder?: boolean;
  tunnel?: boolean;
  density?: number;
  surface?: string;
}

interface ValhallaTraceResponse {
  edges?: ValhallaTraceEdge[];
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

const ROAD_PREFERENCE_PRESETS: Record<
  RoadPreference,
  {
    use_roads: number;
    use_living_streets: number;
    maneuver_penalty: number;
    alley_factor: number;
  }
> = {
  cycleway: {
    use_roads: 0.05,
    use_living_streets: 0.65,
    maneuver_penalty: 7,
    alley_factor: 3.0,
  },
  balanced: {
    use_roads: 0.25,
    use_living_streets: 0.5,
    maneuver_penalty: 6,
    alley_factor: 2.5,
  },
  direct: {
    use_roads: 0.8,
    use_living_streets: 0.2,
    maneuver_penalty: 5,
    alley_factor: 2.0,
  },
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
    const baseRoadPreset =
      ROAD_PREFERENCE_PRESETS[query.roadPreference ?? 'cycleway'];
    const roadPreset = this.applyCyclewayTarget(
      baseRoadPreset,
      query.targetCyclewayRatioPct ?? 0,
    );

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
          ...roadPreset,
          use_hills: useHills,
          use_ferry: 0.0,
          service_penalty: 15,
          service_factor: 1.5,
          gate_penalty: 300,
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

  async analyzeRoadQuality(
    polyline: EncodedPolyline,
    signal?: AbortSignal,
  ): Promise<RoadQualityMetrics | null> {
    try {
      const response = await this.requestJson<ValhallaTraceResponse>(
        '/trace_attributes',
        {
          encoded_polyline: polyline.value,
          costing: 'bicycle',
          shape_match: 'walk_or_snap',
          filters: {
            attributes: [
              'edge.use',
              'edge.cycle_lane',
              'edge.bicycle_network',
              'edge.length',
              'edge.road_class',
              'edge.speed_limit',
              'edge.lane_count',
              'edge.shoulder',
              'edge.tunnel',
              'edge.density',
              'edge.surface',
            ],
            action: 'include',
          },
        },
        signal,
      );

      const edges = response.edges ?? [];
      if (edges.length === 0) {
        return null;
      }

      let totalKm = 0;
      let cyclewayKm = 0;
      let quietRoadKm = 0;
      let residentialKm = 0;
      let arterialKm = 0;
      let highSpeedCarKm = 0;
      let lowVisibilityKm = 0;
      let tunnelKm = 0;
      let poorSurfaceKm = 0;
      let stepsCount = 0;

      for (const edge of edges) {
        const len = edge.length ?? 0;
        if (len <= 0) continue;
        totalKm += len;

        if (edge.use === 'steps') {
          stepsCount++;
          continue;
        }

        const hasBikeLane =
          edge.cycle_lane !== undefined && edge.cycle_lane !== 'none';
        const isDedicatedCycle =
          edge.use === 'cycleway' ||
          edge.use === 'path' ||
          edge.use === 'bridleway' ||
          hasBikeLane ||
          (edge.bicycle_network !== undefined && edge.bicycle_network > 0);

        const isArterial =
          edge.road_class === 'primary' ||
          edge.road_class === 'trunk' ||
          edge.road_class === 'motorway';

        if (isDedicatedCycle) {
          cyclewayKm += len;
        } else if (
          edge.use === 'living_street' ||
          edge.road_class === 'unclassified' ||
          edge.road_class === 'service_other'
        ) {
          quietRoadKm += len;
        } else if (edge.road_class === 'residential') {
          residentialKm += len;
        } else if (isArterial) {
          arterialKm += len;
        }

        // Behind-the-scenes safety metrics
        const speedLimit = edge.speed_limit ?? 0;
        const laneCount = edge.lane_count ?? 1;
        const hasShoulder = edge.shoulder === true;
        const isMotorRamp = edge.use === 'ramp' || edge.use === 'turn_channel';

        if (
          !isDedicatedCycle &&
          (isArterial ||
            isMotorRamp ||
            (speedLimit >= 50 && !hasShoulder) ||
            (laneCount >= 3 && !hasShoulder))
        ) {
          highSpeedCarKm += len;
        }

        const isTunnel = edge.tunnel === true;
        if (isTunnel) {
          tunnelKm += len;
          lowVisibilityKm += len;
        } else if (
          edge.use === 'alley' ||
          edge.use === 'parking_aisle' ||
          edge.use === 'driveway' ||
          ((edge.density ?? 0) >= 13 &&
            (edge.road_class === 'residential' ||
              edge.road_class === 'service_other') &&
            !hasShoulder &&
            !isDedicatedCycle)
        ) {
          lowVisibilityKm += len;
        }

        if (edge.surface && !['paved_smooth', 'paved'].includes(edge.surface)) {
          poorSurfaceKm += len;
        }
      }

      if (totalKm <= 0) {
        return null;
      }

      const cyclewayRatio = Math.min(1, cyclewayKm / totalKm);
      const quietRoadRatio = Math.min(1, quietRoadKm / totalKm);
      const residentialRatio = Math.min(1, residentialKm / totalKm);
      const arterialRatio = Math.min(1, arterialKm / totalKm);
      const highSpeedCarRoadRatio = Math.min(1, highSpeedCarKm / totalKm);
      const lowVisibilityRatio = Math.min(1, lowVisibilityKm / totalKm);
      const tunnelRatio = Math.min(1, tunnelKm / totalKm);
      const poorSurfaceRatio = Math.min(1, poorSurfaceKm / totalKm);

      // Strict weighted comfort score: dedicated cycleway (1.0), quiet road (0.65), residential backstreet (0.30)
      const bikeFriendlyRatio = Math.min(
        1,
        cyclewayRatio * 1.0 + quietRoadRatio * 0.65 + residentialRatio * 0.3,
      );

      return {
        cyclewayRatio,
        quietRoadRatio,
        residentialRatio,
        bikeFriendlyRatio,
        arterialRatio,
        highSpeedCarRoadRatio,
        lowVisibilityRatio,
        tunnelRatio,
        poorSurfaceRatio,
        stepsCount,
      };
    } catch {
      return null;
    }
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

  private applyCyclewayTarget(
    base: {
      use_roads: number;
      use_living_streets: number;
      maneuver_penalty: number;
      alley_factor: number;
    },
    targetCyclewayRatioPct: number,
  ): {
    use_roads: number;
    use_living_streets: number;
    maneuver_penalty: number;
    alley_factor: number;
  } {
    if (targetCyclewayRatioPct <= 0) {
      return base;
    }
    // Map target 1%..100% smoothly across full road tolerance range (0.90 -> 0.01)
    // instead of clamping to the 'cycleway' preset floor.
    const ratio = Math.max(0, Math.min(1, targetCyclewayRatioPct / 100));
    const useRoads = Number(
      Math.max(0.01, 0.9 * (1 - ratio) ** 1.8).toFixed(3),
    );
    const useLivingStreets = Number((0.15 + ratio * 0.7).toFixed(2));
    const maneuverPenalty = Math.round(5 + ratio * 4);
    const alleyFactor = Number((2.0 + ratio * 1.5).toFixed(1));
    return {
      use_roads: useRoads,
      use_living_streets: useLivingStreets,
      maneuver_penalty: maneuverPenalty,
      alley_factor: alleyFactor,
    };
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
