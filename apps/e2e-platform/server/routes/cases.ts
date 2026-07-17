import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { createCaseRepo } from '../repositories/caseRepo'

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
})

const createCaseSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  targetUrl: z.string().url(),
  loginRequired: z.boolean().default(false),
  loginSteps: z.array(stepSchema).optional(),
  steps: z.array(stepSchema),
  tags: z.array(z.string()).default([]),
  status: z.enum(['draft', 'active', 'archived']).default('draft'),
})

const updateCaseSchema = createCaseSchema.partial()

/**
 * Register case CRUD routes.
 */
export const registerCaseRoutes = (
  app: FastifyInstance,
  caseRepo: ReturnType<typeof createCaseRepo>,
) => {
  app.get('/api/cases', async (req) => {
    const { tag, status, search } = req.query as Record<string, string | undefined>
    return caseRepo.list({ tag, status, search })
  })

  app.get('/api/cases/:id', async (req, reply) => {
    const testCase = caseRepo.getById((req.params as { id: string }).id)
    if (!testCase) return reply.code(404).send({ error: 'not found' })
    return testCase
  })

  app.post('/api/cases', async (req, reply) => {
    const parsed = createCaseSchema.safeParse(req.body)
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() })
    return reply.code(201).send(caseRepo.create(parsed.data))
  })

  app.put('/api/cases/:id', async (req, reply) => {
    const { id } = req.params as { id: string }
    const parsed = updateCaseSchema.safeParse(req.body)
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() })
    const updated = caseRepo.update(id, parsed.data)
    if (!updated) return reply.code(404).send({ error: 'not found' })
    return updated
  })

  app.delete('/api/cases/:id', async (req, reply) => {
    if (!caseRepo.delete((req.params as { id: string }).id))
      return reply.code(404).send({ error: 'not found' })
    return reply.code(204).send()
  })
}
