import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { createCaseRepo } from '../repositories/caseRepo';
import { importCases } from '../services/importer';

const stepSchema = z.object({
  id: z.string(),
  type: z.enum([
    'navigate',
    'aiAct',
    'aiTap',
    'aiInput',
    'aiAssert',
    'aiQuery',
    'aiBoolean',
    'aiScroll',
    'aiKeyboardPress',
    'aiHover',
    'wait',
  ]),
  target: z.string().optional(),
  value: z.string().optional(),
  assertion: z.string().optional(),
  prompt: z.string().optional(),
  url: z.string().optional(),
  durationMs: z.number().optional(),
});

const importSchema = z.object({
  source: z.string(),
  cases: z.array(
    z.object({
      name: z.string(),
      description: z.string().optional(),
      targetUrl: z.string(),
      loginRequired: z.boolean().default(false),
      loginSteps: z.array(stepSchema).optional(),
      steps: z.array(stepSchema),
      tags: z.array(z.string()).default([]),
      status: z.enum(['draft', 'active', 'archived']).optional(),
    }),
  ),
});

/**
 * Register import route.
 */
export const registerImportRoute = (
  app: FastifyInstance,
  caseRepo: ReturnType<typeof createCaseRepo>,
) => {
  app.post('/api/import', async (req, reply) => {
    const parsed = importSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    return reply.code(201).send(importCases(caseRepo, parsed.data));
  });
};
