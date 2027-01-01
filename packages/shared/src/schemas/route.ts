import { z } from 'zod';
import { CoordinateDtoSchema } from './common.js';
import { ElevationPointDtoSchema, ElevationSourceSchema } from './elevation.js';

export const BikeTypeSchema = z.enum(['road', 'hybrid', 'cross', 'mountain']);
export type BikeTypeDto = z.infer<typeof BikeTypeSchema>;

export const HillPreferenceSchema = z.enum(['flat', 'balanced', 'hilly']);
export type HillPreferenceDto = z.infer<typeof HillPreferenceSchema>;

export const RoadPreferenceSchema = z.enum(['cycleway', 'balanced', 'direct']);
export type RoadPreferenceDto = z.infer<typeof RoadPreferenceSchema>;

export const RoutePreferencesDtoSchema = z.object({
  target_distance_km: z.number().min(0).max(300).default(0),
  target_elevation_gain_m: z.number().min(0).max(6000).default(0),
  target_cycleway_ratio_pct: z.number().min(0).max(100).default(0),
  bike_type: BikeTypeSchema.default('road'),
  hill_preference: HillPreferenceSchema.default('balanced'),
  road_preference: RoadPreferenceSchema.default('cycleway'),
  loop: z.boolean().default(false),
});

export type RoutePreferencesDto = z.infer<typeof RoutePreferencesDtoSchema>;

export const GenerateRouteRequestSchema = z.object({
  start: CoordinateDtoSchema,
  end: CoordinateDtoSchema,
  waypoints: z.array(CoordinateDtoSchema).max(10).default([]),
  preferences: RoutePreferencesDtoSchema.default({}),
});

export type GenerateRouteRequest = z.infer<typeof GenerateRouteRequestSchema>;

export const RoadBreakdownDtoSchema = z.object({
  dedicated_cycleway_pct: z.number().min(0).max(100),
  quiet_road_pct: z.number().min(0).max(100),
  arterial_road_pct: z.number().min(0).max(100),
  steps_count: z.number().int().nonnegative(),
});

export type RoadBreakdownDto = z.infer<typeof RoadBreakdownDtoSchema>;

export const RouteSummaryDtoSchema = z.object({
  total_distance_m: z.number().nonnegative(),
  estimated_moving_time_s: z.number().nonnegative(),
  total_elevation_gain_m: z.number().nonnegative(),
  total_elevation_loss_m: z.number().nonnegative(),
  max_elevation_m: z.number().finite(),
  min_elevation_m: z.number().finite(),
  elevation_source: ElevationSourceSchema,
  cycleway_ratio_pct: z.number().min(0).max(100).optional(),
  safety_score: z.number().int().min(0).max(100).optional(),
  road_breakdown: RoadBreakdownDtoSchema.optional(),
});

export type RouteSummaryDto = z.infer<typeof RouteSummaryDtoSchema>;

export const AlternativeRouteDtoSchema = z.object({
  summary: RouteSummaryDtoSchema,
  geometry: z.string().min(1),
});

export type AlternativeRouteDto = z.infer<typeof AlternativeRouteDtoSchema>;

export const GenerateRouteResponseSchema = z.object({
  route_id: z.string().min(1),
  summary: RouteSummaryDtoSchema,
  geometry: z.string().min(1),
  elevation_profile: z.array(ElevationPointDtoSchema),
  alternatives: z.array(AlternativeRouteDtoSchema).default([]),
});

export type GenerateRouteResponse = z.infer<typeof GenerateRouteResponseSchema>;
