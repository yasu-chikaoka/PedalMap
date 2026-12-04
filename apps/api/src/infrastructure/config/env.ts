import { z } from 'zod';

const EnvSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  VALHALLA_URL: z.string().url().default('http://valhalla:8002'),
  VALHALLA_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(500)
    .max(30000)
    .default(8000),
  REDIS_URL: z.string().optional(),
  ELEVATION_TILE_CACHE_TTL_SECONDS: z.coerce
    .number()
    .int()
    .min(60)
    .default(15_552_000),
  SPOT_CACHE_TTL_SECONDS: z.coerce.number().int().min(60).default(86_400),
  SPOT_PROVIDER_MODE: z.enum(['mock', 'google']).default('mock'),
  GOOGLE_PLACES_API_KEY: z.string().optional(),
  GSI_BASE_URL: z.string().url().default('https://cyberjapandata.gsi.go.jp'),
  GSI_TIMEOUT_MS: z.coerce.number().int().min(500).max(15000).default(4000),
});

export type AppEnv = z.infer<typeof EnvSchema>;

export function loadEnv(raw: NodeJS.ProcessEnv = process.env): AppEnv {
  return EnvSchema.parse({
    ...raw,
    REDIS_URL: raw.REDIS_URL?.trim() || undefined,
    GOOGLE_PLACES_API_KEY: raw.GOOGLE_PLACES_API_KEY?.trim() || undefined,
  });
}
