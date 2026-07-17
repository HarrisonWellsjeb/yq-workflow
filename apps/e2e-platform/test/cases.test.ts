import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Fastify from 'fastify';
import { createDb } from '../server/db/index';
import { createCaseRepo } from '../server/repositories/caseRepo';
import { registerCaseRoutes } from '../server/routes/cases';

const setup = async () => {
  const { db, close } = createDb(join(tmpdir(), `e2e-cases-${Date.now()}-${Math.random().toString(36).slice(2)}.db`));
  const caseRepo = createCaseRepo(db);
  const app = Fastify();
  registerCaseRoutes(app, caseRepo);
  await app.ready();
  return { app, close };
};

const sampleCase = {
  name: 'Login test',
  targetUrl: 'https://example.com/login',
  loginRequired: false,
  steps: [
    { id: 's1', type: 'aiInput' as const, target: 'username field', value: 'user1' },
    { id: 's2', type: 'aiTap' as const, target: 'submit button' },
  ],
  tags: ['auth'],
};

test('POST /api/cases creates a case', async () => {
  const { app, close } = await setup();
  const res = await app.inject({ method: 'POST', url: '/api/cases', body: sampleCase });
  assert.equal(res.statusCode, 201);
  const body = res.json();
  assert.equal(body.name, 'Login test');
  assert.equal(body.steps.length, 2);
  assert.equal(body.status, 'draft');
  await app.close(); close();
});

test('GET /api/cases lists cases', async () => {
  const { app, close } = await setup();
  await app.inject({ method: 'POST', url: '/api/cases', body: sampleCase });
  const res = await app.inject({ method: 'GET', url: '/api/cases' });
  assert.equal(res.json().length, 1);
  await app.close(); close();
});

test('GET /api/cases/:id returns 404 for missing', async () => {
  const { app, close } = await setup();
  const res = await app.inject({ method: 'GET', url: '/api/cases/nonexistent' });
  assert.equal(res.statusCode, 404);
  await app.close(); close();
});

test('PUT /api/cases/:id updates a case', async () => {
  const { app, close } = await setup();
  const created = (await app.inject({ method: 'POST', url: '/api/cases', body: sampleCase })).json();
  const res = await app.inject({ method: 'PUT', url: `/api/cases/${created.id}`, body: { name: 'Updated' } });
  assert.equal(res.json().name, 'Updated');
  await app.close(); close();
});

test('DELETE /api/cases/:id deletes a case', async () => {
  const { app, close } = await setup();
  const created = (await app.inject({ method: 'POST', url: '/api/cases', body: sampleCase })).json();
  await app.inject({ method: 'DELETE', url: `/api/cases/${created.id}` });
  const list = (await app.inject({ method: 'GET', url: '/api/cases' })).json();
  assert.equal(list.length, 0);
  await app.close(); close();
});

test('GET /api/cases filters by tag', async () => {
  const { app, close } = await setup();
  await app.inject({ method: 'POST', url: '/api/cases', body: sampleCase });
  await app.inject({ method: 'POST', url: '/api/cases', body: { ...sampleCase, name: 'Other', tags: ['smoke'] } });
  const res = await app.inject({ method: 'GET', url: '/api/cases?tag=auth' });
  assert.equal(res.json().length, 1);
  await app.close(); close();
});
