import { z } from 'zod';

export const ElevationSourceSchema = z.enum([
  'valhalla',
  'gsi_dem5a',
  'gsi_dem10b',
]);

export type ElevationSourceDto = z.infer<typeof ElevationSourceSchema>;

export const ElevationPointDtoSchema = z.object({
  distance_m: z.number().nonnegative(),
  elevation_m: z.number().finite(),
  grade_pct: z.number().finite(),
});

export type ElevationPointDto = z.infer<typeof ElevationPointDtoSchema>;

export const ElevationSummaryDtoSchema = z.object({
  total_elevation_gain_m: z.number().nonnegative(),
  total_elevation_loss_m: z.number().nonnegative(),
  max_elevation_m: z.number().finite(),
  min_elevation_m: z.number().finite(),
});

export type ElevationSummaryDto = z.infer<typeof ElevationSummaryDtoSchema>;

// Accommodates dense 300km precision-5 polylines while blocking multi-MB DoS payloads
export const MAX_POLYLINE_LENGTH = 400_000;

export const ElevationProfileRequestSchema = z.object({
  geometry: z.string().min(1).max(MAX_POLYLINE_LENGTH),
  sample_interval_m: z.number().min(10).max(500).default(50),
});

export type ElevationProfileRequest = z.infer<
  typeof ElevationProfileRequestSchema
>;

export const ElevationProfileResponseSchema = z.object({
  source: ElevationSourceSchema,
  summary: ElevationSummaryDtoSchema,
  profile: z.array(ElevationPointDtoSchema),
});

export type ElevationProfileResponse = z.infer<
  typeof ElevationProfileResponseSchema
>;
