import { z } from 'zod';

export const HealthResponseSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  valhalla: z.enum(['ok', 'unreachable']),
  redis: z.enum(['ok', 'unreachable', 'in_memory']),
  spot_provider: z.enum(['mock', 'google']),
  timestamp: z.string(),
});

export type HealthResponse = z.infer<typeof HealthResponseSchema>;
