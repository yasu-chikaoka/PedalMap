import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { CheckSystemHealthUseCase } from '../../application/usecases/checkSystemHealthUseCase.js';
import { ComputeElevationProfileUseCase } from '../../application/usecases/computeElevationProfileUseCase.js';
import { GenerateRouteUseCase } from '../../application/usecases/generateRouteUseCase.js';
import { RecommendSpotsAlongRouteUseCase } from '../../application/usecases/recommendSpotsAlongRouteUseCase.js';
import { DomainError } from '../../domain/shared/errors.js';
import { createElevationRouter } from './routes/elevationRouter.js';
import { createHealthRouter } from './routes/healthRouter.js';
import { createRoutesRouter } from './routes/routesRouter.js';
import { createSpotsRouter } from './routes/spotsRouter.js';

export interface AppDependencies {
  readonly corsOrigin: string;
  readonly generateRouteUseCase: GenerateRouteUseCase;
  readonly computeElevationUseCase: ComputeElevationProfileUseCase;
  readonly recommendSpotsUseCase: RecommendSpotsAlongRouteUseCase;
  readonly checkHealthUseCase: CheckSystemHealthUseCase;
}

export function createApp(deps: AppDependencies): Hono {
  const app = new Hono();

  const allowedOrigins = deps.corsOrigin
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  app.use(
    '*',
    cors({
      origin: (origin) => {
        if (allowedOrigins.includes('*')) return '*';
        if (!origin) return allowedOrigins[0] ?? '*';
        return allowedOrigins.includes(origin) ? origin : '';
      },
      allowMethods: ['GET', 'POST', 'OPTIONS'],
      allowHeaders: ['Content-Type'],
    }),
  );

  // Structured request timing middleware
  app.use('*', async (c, next) => {
    const startedAt = Date.now();
    await next();
    const durationMs = Date.now() - startedAt;
    if (process.env.NODE_ENV !== 'test') {
      console.info(
        JSON.stringify({
          level: 'info',
          method: c.req.method,
          path: c.req.path,
          status: c.res.status,
          duration_ms: durationMs,
        }),
      );
    }
  });

  app.route('/api/v1/routes', createRoutesRouter(deps.generateRouteUseCase));
  app.route(
    '/api/v1/elevation',
    createElevationRouter(deps.computeElevationUseCase),
  );
  app.route('/api/v1/spots', createSpotsRouter(deps.recommendSpotsUseCase));
  app.route('/api/v1/health', createHealthRouter(deps.checkHealthUseCase));

  app.onError((err, c) => {
    if (err instanceof DomainError) {
      return c.json(
        {
          error: {
            code: err.code,
            message: err.message,
            ...(err.details !== undefined ? { details: err.details } : {}),
          },
        },
        err.statusCode as ContentfulStatusCode,
      );
    }

    if (process.env.NODE_ENV !== 'test') {
      console.error(
        JSON.stringify({
          level: 'error',
          message: err.message,
          stack: err.stack,
        }),
      );
    }

    return c.json(
      {
        error: {
          code: 'INTERNAL_SERVER_ERROR',
          message: 'サーバー内部で予期せぬエラーが発生しました',
        },
      },
      500,
    );
  });

  app.notFound((c) =>
    c.json(
      {
        error: {
          code: 'NOT_FOUND',
          message: `Endpoint not found: ${c.req.path}`,
        },
      },
      404,
    ),
  );

  return app;
}
