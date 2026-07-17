import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import Fastify from 'fastify'
import { createDb } from '../server/db/index'
import { createCaseRepo } from '../server/repositories/caseRepo'
import { createRunRepo } from '../server/repositories/runRepo'
import { createSettingsRepo } from '../server/repositories/settingsRepo'
import { registerRunRoutes } from '../server/routes/runs'

const setup = async () => {
  const dataDir = join(tmpdir(), `e2e-runs-${Date.now()}-${Math.random().toString(36).slice(2)}`)
  const { db, close } = createDb(join(dataDir, 'test.db'))
  const caseRepo = createCaseRepo(db)
  const runRepo = createRunRepo(db)
  const settingsRepo = createSettingsRepo(db)
  const app = Fastify()
  registerRunRoutes(app, { runRepo, caseRepo, settingsRepo }, dataDir)
  await app.ready()
  return { app, caseRepo, close }
}

test('GET /api/runs returns empty list', async () => {
  const { app, close } = await setup()
  assert.deepEqual((await app.inject({ method: 'GET', url: '/api/runs' })).json(), [])
  await app.close()
  close()
})

test('GET /api/runs/:id returns 404', async () => {
  const { app, close } = await setup()
  assert.equal((await app.inject({ method: 'GET', url: '/api/runs/xxx' })).statusCode, 404)
  await app.close()
  close()
})

test('POST /api/runs validates caseIds', async () => {
  const { app, close } = await setup()
  assert.equal((await app.inject({ method: 'POST', url: '/api/runs', body: {} })).statusCode, 400)
  await app.close()
  close()
})

test('POST /api/runs creates a run with 202', async () => {
  const { app, caseRepo, close } = await setup()
  const tc = caseRepo.create({
    name: 'T',
    targetUrl: 'https://example.com',
    loginRequired: false,
    steps: [{ id: 's1', type: 'wait', durationMs: 10 }],
    tags: [],
    status: 'active',
  })
  const res = await app.inject({
    method: 'POST',
    url: '/api/runs',
    body: { caseIds: [tc.id] },
  })
  assert.equal(res.statusCode, 202)
  assert.equal(res.json().status, 'pending')
  // Wait for async execution to settle before closing db.
  await new Promise((r) => setTimeout(r, 1500))
  await app.close()
  close()
})

test('GET /api/runs/:id/report returns 404 when no report', async () => {
  const { app, caseRepo, close } = await setup()
  const tc = caseRepo.create({
    name: 'T',
    targetUrl: 'https://example.com',
    loginRequired: false,
    steps: [{ id: 's1', type: 'wait', durationMs: 10 }],
    tags: [],
    status: 'active',
  })
  const run = (
    await app.inject({ method: 'POST', url: '/api/runs', body: { caseIds: [tc.id] } })
  ).json()
  assert.equal(
    (await app.inject({ method: 'GET', url: `/api/runs/${run.id}/report` })).statusCode,
    404,
  )
  // Wait for async execution to settle before closing db.
  await new Promise((r) => setTimeout(r, 1500))
  await app.close()
  close()
})
