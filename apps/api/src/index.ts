import { serve } from '@hono/node-server';
import { buildContainer } from './composition/container.js';
import { loadEnv } from './infrastructure/config/env.js';
import { createApp } from './presentation/http/app.js';

const env = loadEnv();
const container = buildContainer(env);
const app = createApp(container.deps);

const server = serve(
  {
    fetch: app.fetch,
    port: env.PORT,
  },
  (info) => {
    console.info(
      JSON.stringify({
        level: 'info',
        message: 'PedalMap API server listening',
        port: info.port,
        spot_provider_mode: env.SPOT_PROVIDER_MODE,
        valhalla_url: env.VALHALLA_URL,
      }),
    );
  },
);

let shuttingDown = false;
const SHUTDOWN_TIMEOUT_MS = 5000;

const handleShutdown = async (signal: string) => {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;

  console.info(
    JSON.stringify({
      level: 'info',
      message: `Received ${signal}, shutting down gracefully`,
    }),
  );

  // Wait for in-flight HTTP requests to drain before closing Redis/resources.
  // Keep forceTimer ref'd so container.shutdown() always executes even if server.close stalls.
  await new Promise<void>((resolve) => {
    const forceTimer = setTimeout(resolve, SHUTDOWN_TIMEOUT_MS);
    server.close(() => {
      clearTimeout(forceTimer);
      resolve();
    });
  });

  await container.shutdown();
  process.exit(0);
};

process.on('SIGINT', () => void handleShutdown('SIGINT'));
process.on('SIGTERM', () => void handleShutdown('SIGTERM'));
