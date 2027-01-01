import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { CheckSystemHealthUseCase } from '../../application/usecases/checkSystemHealthUseCase.js';
import { ComputeElevationProfileUseCase } from '../../application/usecases/computeElevationProfileUseCase.js';
import { GenerateRouteUseCase } from '../../application/usecases/generateRouteUseCase.js';
import { RecommendSpotsAlongRouteUseCase } from '../../application/usecases/recommendSpotsAlongRouteUseCase.js';
import { DomainError, DomainErrorCode } from '../../domain/shared/errors.js';
import { createElevationRouter } from './routes/elevationRouter.js';
import { createHealthRouter } from './routes/healthRouter.js';
import { createRoutesRouter } from './routes/routesRouter.js';
import { createSpotsRouter } from './routes/spotsRouter.js';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LOG_LEVEL_RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const DOMAIN_ERROR_HTTP_STATUS: Record<DomainErrorCode, ContentfulStatusCode> =
  {
    VALIDATION_ERROR: 400,
    ROUTE_NOT_FOUND: 404,
    EXTERNAL_SERVICE_ERROR: 502,
  };

// 1 MB accommodates worst-case JSON-escaped MAX_POLYLINE_LENGTH (400k chars -> <=800 KB)
const MAX_REQUEST_BODY_BYTES = 1024 * 1024;

export interface AppDependencies {
  readonly corsOrigin: string;
  readonly logLevel?: LogLevel;
  readonly generateRouteUseCase: GenerateRouteUseCase;
  readonly computeElevationUseCase: ComputeElevationProfileUseCase;
  readonly recommendSpotsUseCase: RecommendSpotsAlongRouteUseCase;
  readonly checkHealthUseCase: CheckSystemHealthUseCase;
}

export function createApp(deps: AppDependencies): Hono {
  const app = new Hono();
  const minLogRank = LOG_LEVEL_RANK[deps.logLevel ?? 'info'];
  const shouldLog = (level: LogLevel): boolean =>
    process.env.NODE_ENV !== 'test' && LOG_LEVEL_RANK[level] >= minLogRank;

  const allowedOrigins = deps.corsOrigin
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  app.use(
    '*',
    cors({
      origin: (origin) => {
        if (allowedOrigins.includes('*')) return '*';
        if (!origin) return '';
        return allowedOrigins.includes(origin) ? origin : '';
      },
      allowMethods: ['GET', 'POST', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'X-Request-Id'],
      exposeHeaders: ['X-Request-Id'],
    }),
  );

  // Enforce strict request payload size limit to protect against DoS
  app.use(
    '/api/*',
    bodyLimit({
      maxSize: MAX_REQUEST_BODY_BYTES,
      onError: (c) =>
        c.json(
          {
            error: {
              code: 'PAYLOAD_TOO_LARGE',
              message: `リクエストサイズが上限（${MAX_REQUEST_BODY_BYTES} bytes）を超えています`,
            },
          },
          413,
        ),
    }),
  );

  // Structured request tracing & timing middleware
  app.use('*', async (c, next) => {
    const requestId =
      c.req.header('x-request-id')?.trim().slice(0, 64) ||
      randomUUID().slice(0, 12);
    c.header('X-Request-Id', requestId);
    const startedAt = Date.now();
    await next();
    const durationMs = Date.now() - startedAt;
    if (shouldLog('info')) {
      console.info(
        JSON.stringify({
          level: 'info',
          request_id: requestId,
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
    const requestId = c.res.headers.get('X-Request-Id') ?? undefined;
    if (err instanceof DomainError) {
      const statusCode = DOMAIN_ERROR_HTTP_STATUS[err.code] ?? 500;
      return c.json(
        {
          error: {
            code: err.code,
            message: err.message,
            ...(err.details !== undefined ? { details: err.details } : {}),
          },
        },
        statusCode,
      );
    }

    if (shouldLog('error')) {
      console.error(
        JSON.stringify({
          level: 'error',
          request_id: requestId,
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
