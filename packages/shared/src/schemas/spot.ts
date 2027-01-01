import { z } from 'zod';
import { CoordinateDtoSchema } from './common.js';
import { MAX_POLYLINE_LENGTH } from './elevation.js';

export const SpotCategorySchema = z.enum([
  'cafe',
  'restaurant',
  'convenience_store',
  'scenic',
]);

export type SpotCategoryDto = z.infer<typeof SpotCategorySchema>;

export const SpotsAlongRouteRequestSchema = z.object({
  geometry: z.string().min(1).max(MAX_POLYLINE_LENGTH),
  categories: z
    .array(SpotCategorySchema)
    .min(1)
    .max(4)
    .default(['cafe', 'restaurant', 'convenience_store']),
  max_results: z.number().int().min(1).max(20).default(10),
  max_detour_m: z.number().min(100).max(5000).default(1000),
});

export type SpotsAlongRouteRequest = z.infer<
  typeof SpotsAlongRouteRequestSchema
>;

export const StopDtoSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: SpotCategorySchema,
  rating: z.number().min(0).max(5),
  user_rating_count: z.number().int().nonnegative(),
  location: CoordinateDtoSchema,
  distance_from_start_m: z.number().nonnegative(),
  detour_distance_m: z.number().nonnegative(),
  open_now: z.boolean().nullable(),
  google_maps_uri: z.string().url().optional(),
});

export type StopDto = z.infer<typeof StopDtoSchema>;

export const SpotsAlongRouteResponseSchema = z.object({
  provider: z.enum(['mock', 'google']),
  stops: z.array(StopDtoSchema),
});

export type SpotsAlongRouteResponse = z.infer<
  typeof SpotsAlongRouteResponseSchema
>;
