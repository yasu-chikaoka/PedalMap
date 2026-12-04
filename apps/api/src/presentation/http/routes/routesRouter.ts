import { zValidator } from '@hono/zod-validator';
import { GenerateRouteRequestSchema } from '@pedalmap/shared';
import { Hono } from 'hono';
import { GenerateRouteUseCase } from '../../../application/usecases/generateRouteUseCase.js';
import { RoutePreferences } from '../../../domain/routing/routePreferences.js';
import { Coordinate } from '../../../domain/shared/coordinate.js';
import { mapRoutePlanToDto } from '../mappers.js';

export function createRoutesRouter(
  generateRouteUseCase: GenerateRouteUseCase,
): Hono {
  const router = new Hono();

  router.post(
    '/',
    zValidator('json', GenerateRouteRequestSchema, (result, c) => {
      if (!result.success) {
        return c.json(
          {
            error: {
              code: 'VALIDATION_ERROR',
              message: 'リクエストパラメータが不正です',
              details: result.error.flatten(),
            },
          },
          400,
        );
      }
      return undefined;
    }),
    async (c) => {
      const body = c.req.valid('json');
      const plan = await generateRouteUseCase.execute(
        {
          start: Coordinate.create(body.start.lat, body.start.lon),
          end: Coordinate.create(body.end.lat, body.end.lon),
          waypoints: body.waypoints.map((wp) =>
            Coordinate.create(wp.lat, wp.lon),
          ),
          preferences: RoutePreferences.create({
            targetDistanceKm: body.preferences.target_distance_km,
            targetElevationGainM: body.preferences.target_elevation_gain_m,
            targetCyclewayRatioPct: body.preferences.target_cycleway_ratio_pct,
            bikeType: body.preferences.bike_type,
            hillPreference: body.preferences.hill_preference,
            roadPreference: body.preferences.road_preference,
            isLoop: body.preferences.loop,
          }),
        },
        c.req.raw.signal,
      );

      return c.json(mapRoutePlanToDto(plan), 200);
    },
  );

  return router;
}
