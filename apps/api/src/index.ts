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

const handleShutdown = async (signal: string) => {
  console.info(
    JSON.stringify({
      level: 'info',
      message: `Received ${signal}, shutting down`,
    }),
  );
  server.close();
  await container.shutdown();
  process.exit(0);
};

process.on('SIGINT', () => void handleShutdown('SIGINT'));
process.on('SIGTERM', () => void handleShutdown('SIGTERM'));
