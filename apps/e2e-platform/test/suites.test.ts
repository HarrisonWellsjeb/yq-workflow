import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Fastify from 'fastify';
import { createDb } from '../server/db/index';
import { createSuiteRepo } from '../server/repositories/suiteRepo';
import { registerSuiteRoutes } from '../server/routes/suites';

const setup = async () => {
  const { db, close } = createDb(join(tmpdir(), `e2e-suites-${Date.now()}-${Math.random().toString(36).slice(2)}.db`));
  const suiteRepo = createSuiteRepo(db);
  const app = Fastify();
  registerSuiteRoutes(app, suiteRepo);
  await app.ready();
  return { app, close };
};

test('POST /api/suites creates a suite', async () => {
  const { app, close } = await setup();
  const res = await app.inject({
    method: 'POST',
    url: '/api/suites',
    body: { name: 'Smoke suite', caseIds: ['c1', 'c2'] },
  });
  assert.equal(res.statusCode, 201);
  assert.deepEqual(res.json().caseIds, ['c1', 'c2']);
  await app.close();
  close();
});

test('GET /api/suites lists suites', async () => {
  const { app, close } = await setup();
  await app.inject({ method: 'POST', url: '/api/suites', body: { name: 'S1', caseIds: [] } });
  await app.inject({ method: 'POST', url: '/api/suites', body: { name: 'S2', caseIds: [] } });
  assert.equal((await app.inject({ method: 'GET', url: '/api/suites' })).json().length, 2);
  await app.close();
  close();
});

test('GET /api/suites/:id returns 404 for missing', async () => {
  const { app, close } = await setup();
  const res = await app.inject({ method: 'GET', url: '/api/suites/nonexistent' });
  assert.equal(res.statusCode, 404);
  await app.close();
  close();
});

test('PUT /api/suites/:id updates a suite', async () => {
  const { app, close } = await setup();
  const created = (await app.inject({ method: 'POST', url: '/api/suites', body: { name: 'S1', caseIds: [] } })).json();
  const res = await app.inject({ method: 'PUT', url: `/api/suites/${created.id}`, body: { name: 'Updated' } });
  assert.equal(res.json().name, 'Updated');
  await app.close();
  close();
});

test('DELETE /api/suites/:id deletes a suite', async () => {
  const { app, close } = await setup();
  const created = (await app.inject({ method: 'POST', url: '/api/suites', body: { name: 'S1', caseIds: [] } })).json();
  const res = await app.inject({ method: 'DELETE', url: `/api/suites/${created.id}` });
  assert.equal(res.statusCode, 204);
  await app.close();
  close();
});
