import type {
  ElevationProfileResponse,
  GenerateRouteResponse,
  HealthResponse,
  RouteSummaryDto,
  SpotsAlongRouteResponse,
  StopDto,
} from '@pedalmap/shared';
import { SystemHealthStatus } from '../../application/usecases/checkSystemHealthUseCase.js';
import { RecommendSpotsResult } from '../../application/usecases/recommendSpotsAlongRouteUseCase.js';
import { ElevationProfile } from '../../domain/elevation/elevationProfile.js';
import { RoutePlan, RouteSummary } from '../../domain/routing/routePlan.js';
import { Spot } from '../../domain/spot/spot.js';

function mapRouteSummary(summary: RouteSummary): RouteSummaryDto {
  return {
    total_distance_m: Math.round(summary.distance.meters),
    estimated_moving_time_s: summary.estimatedMovingTimeSeconds,
    total_elevation_gain_m: summary.elevation.totalElevationGainM,
    total_elevation_loss_m: summary.elevation.totalElevationLossM,
    max_elevation_m: summary.elevation.maxElevationM,
    min_elevation_m: summary.elevation.minElevationM,
    elevation_source: summary.elevationSource,
    ...(summary.cyclewayRatioPct !== undefined
      ? { cycleway_ratio_pct: summary.cyclewayRatioPct }
      : {}),
    ...(summary.safetyScore !== undefined
      ? { safety_score: summary.safetyScore }
      : {}),
    ...(summary.roadBreakdown
      ? {
          road_breakdown: {
            dedicated_cycleway_pct: summary.roadBreakdown.dedicatedCyclewayPct,
            quiet_road_pct: summary.roadBreakdown.quietRoadPct,
            arterial_road_pct: summary.roadBreakdown.arterialRoadPct,
            steps_count: summary.roadBreakdown.stepsCount,
          },
        }
      : {}),
  };
}

export function mapRoutePlanToDto(plan: RoutePlan): GenerateRouteResponse {
  return {
    route_id: plan.id,
    summary: mapRouteSummary(plan.summary),
    geometry: plan.polyline5.value,
    elevation_profile: plan.elevationProfile.map((p) => ({
      distance_m: p.distanceM,
      elevation_m: p.elevationM,
      grade_pct: p.gradePct,
    })),
    alternatives: plan.alternatives.map((alt) => ({
      summary: mapRouteSummary(alt.summary),
      geometry: alt.polyline5.value,
    })),
  };
}

export function mapElevationProfileToDto(
  profile: ElevationProfile,
): ElevationProfileResponse {
  return {
    source: profile.source,
    summary: {
      total_elevation_gain_m: profile.summary.totalElevationGainM,
      total_elevation_loss_m: profile.summary.totalElevationLossM,
      max_elevation_m: profile.summary.maxElevationM,
      min_elevation_m: profile.summary.minElevationM,
    },
    profile: profile.samples.map((s) => ({
      distance_m: s.distanceM,
      elevation_m: s.elevationM,
      grade_pct: s.gradePct,
    })),
  };
}

function mapSpotToDto(spot: Spot): StopDto {
  return {
    id: spot.id,
    name: spot.name,
    category: spot.category,
    rating: spot.rating,
    user_rating_count: spot.userRatingCount,
    location: {
      lat: spot.location.lat,
      lon: spot.location.lon,
    },
    distance_from_start_m: spot.distanceFromStartM,
    detour_distance_m: spot.detourDistanceM,
    open_now: spot.openNow,
    ...(spot.googleMapsUri ? { google_maps_uri: spot.googleMapsUri } : {}),
  };
}

export function mapSpotsResultToDto(
  result: RecommendSpotsResult,
): SpotsAlongRouteResponse {
  return {
    provider: result.provider,
    stops: result.stops.map(mapSpotToDto),
  };
}

export function mapHealthToDto(status: SystemHealthStatus): HealthResponse {
  return {
    status: status.status,
    valhalla: status.valhalla,
    redis: status.redis,
    spot_provider: status.spotProvider,
    timestamp: status.timestamp,
  };
}
