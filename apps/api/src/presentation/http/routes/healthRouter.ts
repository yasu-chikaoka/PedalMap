import { Hono } from 'hono';
import { CheckSystemHealthUseCase } from '../../../application/usecases/checkSystemHealthUseCase.js';
import { mapHealthToDto } from '../mappers.js';

export function createHealthRouter(
  checkHealthUseCase: CheckSystemHealthUseCase,
): Hono {
  const router = new Hono();

  router.get('/', async (c) => {
    const status = await checkHealthUseCase.execute(c.req.raw.signal);
    return c.json(mapHealthToDto(status), 200);
  });

  return router;
}
