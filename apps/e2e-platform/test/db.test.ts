import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createDb } from '../server/db/index';

const tmpDb = () =>
  join(tmpdir(), `e2e-test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`);

test('createDb creates tables', () => {
  const { db, close } = createDb(tmpDb());
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
    .all() as Array<{ name: string }>;
  const names = tables.map((t) => t.name);
  assert.ok(names.includes('test_cases'));
  assert.ok(names.includes('test_suites'));
  assert.ok(names.includes('test_runs'));
  assert.ok(names.includes('app_settings'));
  close();
});

test('createDb is idempotent', () => {
  const path = tmpDb();
  const h1 = createDb(path);
  h1.close();
  const h2 = createDb(path);
  h2.close();
});

test('can insert and query a test_case', () => {
  const { db, close } = createDb(tmpDb());
  db.prepare(
    `INSERT INTO test_cases (id, name, description, target_url, login_required, steps, tags, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    'c1',
    'Test',
    null,
    'https://example.com',
    0,
    '[]',
    '[]',
    'draft',
    new Date().toISOString(),
    new Date().toISOString(),
  );
  const row = db.prepare('SELECT * FROM test_cases WHERE id = ?').get('c1') as {
    name: string;
  };
  assert.equal(row.name, 'Test');
  close();
});
