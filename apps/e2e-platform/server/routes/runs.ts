import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import type { createRunRepo } from '../repositories/runRepo'
import type { createCaseRepo } from '../repositories/caseRepo'
import type { createSettingsRepo } from '../repositories/settingsRepo'
import { runCase } from '../services/runner'

const createRunSchema = z.object({
  caseIds: z.array(z.string()).min(1),
  config: z
    .object({
      headless: z.boolean().optional(),
      viewport: z.object({ width: z.number(), height: z.number() }).optional(),
      aiModel: z.string().optional(),
      timeoutMs: z.number().optional(),
    })
    .optional(),
})

/**
 * Register run routes: create, list, detail, SSE stream, report.
 */
export const registerRunRoutes = (
  app: FastifyInstance,
  repos: {
    runRepo: ReturnType<typeof createRunRepo>
    caseRepo: ReturnType<typeof createCaseRepo>
    settingsRepo: ReturnType<typeof createSettingsRepo>
  },
  dataDir: string,
) => {
  const { runRepo, caseRepo, settingsRepo } = repos

  app.get('/api/runs', async () => runRepo.list())

  app.get('/api/runs/:id', async (req, reply) => {
    const run = runRepo.getById((req.params as { id: string }).id)
    if (!run) return reply.code(404).send({ error: 'not found' })
    return run
  })

  app.post('/api/runs', async (req, reply) => {
    const parsed = createRunSchema.safeParse(req.body)
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() })
    const appConfig = settingsRepo.getConfig()
    const config = {
      headless: parsed.data.config?.headless ?? appConfig.defaultRunConfig.headless,
      viewport: parsed.data.config?.viewport ?? appConfig.defaultRunConfig.viewport,
      timeoutMs: parsed.data.config?.timeoutMs ?? appConfig.defaultRunConfig.timeoutMs,
      aiModel: parsed.data.config?.aiModel ?? appConfig.defaultRunConfig.aiModel,
    }
    const run = runRepo.create({ caseIds: parsed.data.caseIds, config })

    // Async execution — fire and forget; status is tracked in DB.
    const executeRun = async () => {
      runRepo.updateStatus(run.id, 'running')
      for (const caseId of run.caseIds) {
        const testCase = caseRepo.getById(caseId)
        if (!testCase) continue
        try {
          const result = await runCase(testCase, config)
          runRepo.appendResult(run.id, result)
        } catch (e) {
          runRepo.appendResult(run.id, {
            caseId,
            caseName: testCase.name,
            status: 'failed',
            durationMs: 0,
            stepResults: [],
            errorMessage: e instanceof Error ? e.message : String(e),
          })
        }
      }
      const updated = runRepo.getById(run.id)
      const allPassed = updated?.results.every((r) => r.status === 'passed') ?? false
      runRepo.updateStatus(run.id, allPassed ? 'completed' : 'failed', updated?.results)
    }
    executeRun().catch(() => runRepo.updateStatus(run.id, 'failed'))
    return reply.code(202).send(run)
  })

  app.get('/api/runs/:id/stream', async (req, reply) => {
    const runId = (req.params as { id: string }).id
    const run = runRepo.getById(runId)
    if (!run) return reply.code(404).send({ error: 'not found' })

    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    })

    const sendEvent = (event: string, data: unknown) => {
      reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    }

    sendEvent('run:start', { runId, caseIds: run.caseIds })

    const interval = setInterval(() => {
      const current = runRepo.getById(runId)
      if (!current) {
        clearInterval(interval)
        reply.raw.end()
        return
      }
      sendEvent('run:progress', {
        status: current.status,
        resultsCount: current.results.length,
        results: current.results,
      })
      if (current.status === 'completed' || current.status === 'failed') {
        sendEvent('run:end', current)
        clearInterval(interval)
        reply.raw.end()
      }
    }, 1000)

    req.raw.on('close', () => clearInterval(interval))
  })

  app.get('/api/runs/:id/report', async (req, reply) => {
    const run = runRepo.getById((req.params as { id: string }).id)
    if (!run) return reply.code(404).send({ error: 'not found' })

    for (const result of run.results) {
      if (result.midsceneReportPath) {
        try {
          const reportPath = join(
            dataDir,
            'midscene_run',
            'report',
            `${result.midsceneReportPath}.html`,
          )
          reply.type('text/html')
          return await readFile(reportPath, 'utf-8')
        } catch {
          // fall through to 404
        }
      }
    }
    return reply.code(404).send({ error: 'no report available' })
  })
}
