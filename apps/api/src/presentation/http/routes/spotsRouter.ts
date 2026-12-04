import { zValidator } from '@hono/zod-validator';
import { SpotsAlongRouteRequestSchema } from '@pedalmap/shared';
import { Hono } from 'hono';
import { RecommendSpotsAlongRouteUseCase } from '../../../application/usecases/recommendSpotsAlongRouteUseCase.js';
import { EncodedPolyline } from '../../../domain/shared/polyline.js';
import { mapSpotsResultToDto } from '../mappers.js';

export function createSpotsRouter(
  recommendSpotsUseCase: RecommendSpotsAlongRouteUseCase,
): Hono {
  const router = new Hono();

  router.post(
    '/along-route',
    zValidator('json', SpotsAlongRouteRequestSchema, (result, c) => {
      if (!result.success) {
        return c.json(
          {
            error: {
              code: 'VALIDATION_ERROR',
              message: 'スポット検索のリクエストが不正です',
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
      const result = await recommendSpotsUseCase.execute(
        {
          polyline5: EncodedPolyline.fromPrecision5(body.geometry),
          categories: body.categories,
          maxResults: body.max_results,
          maxDetourMeters: body.max_detour_m,
        },
        c.req.raw.signal,
      );

      return c.json(mapSpotsResultToDto(result), 200);
    },
  );

  return router;
}
