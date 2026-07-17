import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { createSuiteRepo } from '../repositories/suiteRepo';

const createSuiteSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  caseIds: z.array(z.string()).default([]),
});
const updateSuiteSchema = createSuiteSchema.partial();

/**
 * Register suite CRUD routes.
 */
export const registerSuiteRoutes = (
  app: FastifyInstance,
  suiteRepo: ReturnType<typeof createSuiteRepo>,
) => {
  app.get('/api/suites', async () => suiteRepo.list());

  app.get('/api/suites/:id', async (req, reply) => {
    const suite = suiteRepo.getById((req.params as { id: string }).id);
    if (!suite) return reply.code(404).send({ error: 'not found' });
    return suite;
  });

  app.post('/api/suites', async (req, reply) => {
    const parsed = createSuiteSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    return reply.code(201).send(suiteRepo.create(parsed.data));
  });

  app.put('/api/suites/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = updateSuiteSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    const updated = suiteRepo.update(id, parsed.data);
    if (!updated) return reply.code(404).send({ error: 'not found' });
    return updated;
  });

  app.delete('/api/suites/:id', async (req, reply) => {
    if (!suiteRepo.delete((req.params as { id: string }).id))
      return reply.code(404).send({ error: 'not found' });
    return reply.code(204).send();
  });
};
