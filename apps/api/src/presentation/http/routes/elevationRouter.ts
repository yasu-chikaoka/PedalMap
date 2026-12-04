import { zValidator } from '@hono/zod-validator';
import { ElevationProfileRequestSchema } from '@pedalmap/shared';
import { Hono } from 'hono';
import { ComputeElevationProfileUseCase } from '../../../application/usecases/computeElevationProfileUseCase.js';
import { EncodedPolyline } from '../../../domain/shared/polyline.js';
import { mapElevationProfileToDto } from '../mappers.js';

export function createElevationRouter(
  computeElevationUseCase: ComputeElevationProfileUseCase,
): Hono {
  const router = new Hono();

  router.post(
    '/profile',
    zValidator('json', ElevationProfileRequestSchema, (result, c) => {
      if (!result.success) {
        return c.json(
          {
            error: {
              code: 'VALIDATION_ERROR',
              message: '標高プロファイルのリクエストが不正です',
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
      const profile = await computeElevationUseCase.execute(
        {
          polyline5: EncodedPolyline.fromPrecision5(body.geometry),
          sampleIntervalM: body.sample_interval_m,
        },
        c.req.raw.signal,
      );

      return c.json(mapElevationProfileToDto(profile), 200);
    },
  );

  return router;
}
