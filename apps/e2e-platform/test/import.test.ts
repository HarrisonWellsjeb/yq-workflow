import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Fastify from 'fastify';
import { createDb } from '../server/db/index';
import { createCaseRepo } from '../server/repositories/caseRepo';
import { createSettingsRepo } from '../server/repositories/settingsRepo';
import { registerImportRoute } from '../server/routes/import';
import { registerConfigRoutes } from '../server/routes/config';

const setup = async () => {
  const { db, close } = createDb(
    join(tmpdir(), `e2e-imp-${Date.now()}-${Math.random().toString(36).slice(2)}.db`),
  );
  const caseRepo = createCaseRepo(db);
  const settingsRepo = createSettingsRepo(db);
  const app = Fastify();
  registerImportRoute(app, caseRepo);
  registerConfigRoutes(app, settingsRepo);
  await app.ready();
  return { app, close };
};

test('POST /api/import imports cases', async () => {
  const { app, close } = await setup();
  const res = await app.inject({
    method: 'POST',
    url: '/api/import',
    body: {
      source: 'openapi',
      cases: [
        {
          name: 'Login test',
          targetUrl: 'https://app.example.com/login',
          steps: [
            { id: 's1', type: 'aiInput', target: 'username', value: 'user' },
            { id: 's2', type: 'aiTap', target: 'login button' },
          ],
        },
      ],
    },
  });
  assert.equal(res.statusCode, 201);
  assert.equal(res.json().imported.length, 1);
  assert.equal(res.json().errors.length, 0);
  await app.close();
  close();
});

test('GET /api/config returns default config', async () => {
  const { app, close } = await setup();
  const res = await app.inject({ method: 'GET', url: '/api/config' });
  assert.equal(res.json().defaultRunConfig.headless, true);
  await app.close();
  close();
});

test('PUT /api/config saves config', async () => {
  const { app, close } = await setup();
  const res = await app.inject({
    method: 'PUT',
    url: '/api/config',
    body: {
      defaultRunConfig: {
        headless: false,
        viewport: { width: 1920, height: 1080 },
        timeoutMs: 120000,
      },
      targetUrls: ['https://app.example.com'],
    },
  });
  assert.equal(res.json().defaultRunConfig.headless, false);
  await app.close();
  close();
});
