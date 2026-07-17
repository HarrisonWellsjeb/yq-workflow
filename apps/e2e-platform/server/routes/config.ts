import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { createSettingsRepo } from '../repositories/settingsRepo';

const configSchema = z.object({
  defaultRunConfig: z.object({
    headless: z.boolean(),
    viewport: z.object({ width: z.number(), height: z.number() }),
    aiModel: z.string().optional(),
    timeoutMs: z.number(),
  }),
  targetUrls: z.array(z.string()),
});

/**
 * Register config routes.
 */
export const registerConfigRoutes = (
  app: FastifyInstance,
  settingsRepo: ReturnType<typeof createSettingsRepo>,
) => {
  app.get('/api/config', async () => settingsRepo.getConfig());

  app.put('/api/config', async (req, reply) => {
    const parsed = configSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    return settingsRepo.saveConfig(parsed.data);
  });
};
