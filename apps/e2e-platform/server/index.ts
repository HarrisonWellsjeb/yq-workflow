import Fastify from 'fastify'
import { fastifyStatic } from '@fastify/static'
import { fastifyCors } from '@fastify/cors'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'
import { loadEnv } from './env'
import { createDb } from './db'
import { createCaseRepo } from './repositories/caseRepo'
import { createSuiteRepo } from './repositories/suiteRepo'
import { createRunRepo } from './repositories/runRepo'
import { createSettingsRepo } from './repositories/settingsRepo'
import { registerCaseRoutes } from './routes/cases'
import { registerSuiteRoutes } from './routes/suites'
import { registerRunRoutes } from './routes/runs'
import { registerImportRoute } from './routes/import'
import { registerConfigRoutes } from './routes/config'

const __dirname = dirname(fileURLToPath(import.meta.url))

const start = async () => {
  const env = loadEnv()
  const { db, close } = createDb(env.dbPath)
  const caseRepo = createCaseRepo(db)
  const suiteRepo = createSuiteRepo(db)
  const runRepo = createRunRepo(db)
  const settingsRepo = createSettingsRepo(db)

  const app = Fastify({ logger: true })
  await app.register(fastifyCors, { origin: true })

  app.get('/healthz', async () => ({ status: 'ok' }))
  registerCaseRoutes(app, caseRepo)
  registerSuiteRoutes(app, suiteRepo)
  registerRunRoutes(app, { runRepo, caseRepo, settingsRepo }, env.dataDir)
  registerImportRoute(app, caseRepo)
  registerConfigRoutes(app, settingsRepo)

  const webDist = join(__dirname, '..', 'web')
  if (existsSync(webDist)) {
    await app.register(fastifyStatic, { root: webDist, prefix: '/', wildcard: false })
    app.setNotFoundHandler(async (req, reply) => {
      if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'not found' })
      return reply.sendFile('index.html')
    })
  }

  try {
    await app.listen({ port: env.port, host: '0.0.0.0' })
    console.log(`e2e-platform listening on :${env.port}`)
  } catch (e) {
    console.error(e)
    close()
    process.exit(1)
  }
}

start()
