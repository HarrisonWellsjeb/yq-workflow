# E2E 测试管理平台 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 构建 apps/e2e-platform — 一个包含前端和后端的 E2E 测试用例管理平台，使用 Midscene.js + Puppeteer 执行测试。

**Architecture:** 单体 Fastify app（后端 API + Midscene 执行引擎 + React 前端静态托管），SQLite 持久化，Docker 部署。

**Tech Stack:** Fastify 5, React 19, shadcn/ui (Radix + Tailwind), better-sqlite3, puppeteer, @midscene/web, Vite, zod, pnpm workspace

## Global Constraints

- pnpm workspace (`pnpm@9.7.0`)，Node >= 20
- 全包 ESM (`"type": "module"`)
- TypeScript strict mode（继承 `tsconfig.base.json`）
- 源码为 `.ts` / `.tsx`，无 `.js` / `.mjs` 源码文件
- ESLint + Prettier 必须通过（`pnpm verify`）
- 测试用 `node --import tsx --test`（与 webhook app 一致）
- 函数签名需写 JSDoc
- 无 CI，无 pre-commit hooks
- 使用 shadcn/ui 默认样式（浅色/暗色主题），不使用 Linear 设计系统

## File Structure

```
apps/e2e-platform/
├── package.json
├── tsconfig.json
├── tsconfig.server.json
├── Dockerfile
├── .gitignore
├── shared/
│   └── types.ts                  # 前后端共享类型
├── server/
│   ├── index.ts                  # Fastify 入口
│   ├── env.ts                    # 配置
│   ├── db/
│   │   ├── index.ts              # better-sqlite3 连接
│   │   └── schema.ts             # 建表 + 迁移
│   ├── repositories/
│   │   ├── caseRepo.ts           # 用例 CRUD
│   │   ├── suiteRepo.ts          # 套件 CRUD
│   │   ├── runRepo.ts            # 执行记录 CRUD
│   │   └── settingsRepo.ts       # 系统配置
│   ├── routes/
│   │   ├── cases.ts
│   │   ├── suites.ts
│   │   ├── runs.ts               # 执行 + 结果 + SSE
│   │   ├── import.ts
│   │   └── config.ts
│   └── services/
│       ├── runner.ts             # Midscene 执行引擎
│       └── importer.ts           # 用例导入转换
├── test/
│   ├── db.test.ts
│   ├── cases.test.ts
│   ├── suites.test.ts
│   ├── import.test.ts
│   ├── runner.test.ts
│   └── runs.test.ts
├── web/
│   ├── vite.config.ts
│   ├── index.html
│   ├── tailwind.config.ts
│   ├── postcss.config.js
│   ├── components.json
│   └── src/
│       ├── main.tsx
│       ├── App.tsx
│       ├── lib/
│       │   ├── api.ts
│       │   ├── utils.ts
│       │   └── types.ts
│       ├── components/ui/         # shadcn/ui 组件
│       ├── pages/
│       │   ├── CaseList.tsx
│       │   ├── CaseEditor.tsx
│       │   ├── SuiteList.tsx
│       │   ├── RunList.tsx
│       │   ├── RunDetail.tsx
│       │   ├── Import.tsx
│       │   └── Settings.tsx
│       └── styles/
│           └── globals.css
└── docker-compose.yml            # 根目录
```

---

### Task 1: Package Scaffolding + Shared Types

**Files:**
- Create: `apps/e2e-platform/package.json`
- Create: `apps/e2e-platform/tsconfig.json`
- Create: `apps/e2e-platform/tsconfig.server.json`
- Create: `apps/e2e-platform/.gitignore`
- Create: `apps/e2e-platform/shared/types.ts`

**Interfaces:**
- Produces: `shared/types.ts` — 所有后续 task 的类型定义来源

- [ ] **Step 1: Create package.json**

```json
{
  "name": "@yq-workflow/e2e-platform",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "description": "E2E 测试用例管理平台 — Midscene.js + Puppeteer",
  "scripts": {
    "dev": "tsx watch server/index.ts",
    "dev:web": "vite",
    "build": "vite build && tsc -p tsconfig.server.json",
    "start": "node dist/server/index.js",
    "typecheck": "tsc --noEmit",
    "test": "node --import tsx --test test/*.test.ts"
  },
  "engines": {
    "node": ">=20"
  }
}
```

- [ ] **Step 2: Create tsconfig.json**

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "rootDir": ".",
    "jsx": "react-jsx",
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "paths": {
      "@shared/*": ["./shared/*"],
      "@server/*": ["./server/*"],
      "@/*": ["./web/src/*"]
    }
  },
  "include": ["shared/**/*.ts", "server/**/*.ts", "web/**/*.tsx", "web/**/*.ts", "test/**/*.ts"]
}
```

Create `apps/e2e-platform/tsconfig.server.json`:

```json
{
  "extends": "./tsconfig.json",
  "compilerOptions": {
    "outDir": "dist",
    "noEmit": false,
    "declaration": false,
    "lib": ["ES2022"]
  },
  "include": ["shared/**/*.ts", "server/**/*.ts"],
  "exclude": ["web/**", "test/**"]
}
```

- [ ] **Step 3: Create .gitignore**

```
dist/
data/
node_modules/
*.db
midscene_run/
```

- [ ] **Step 4: Create shared/types.ts**

```typescript
/** 测试步骤类型 */
export type StepType =
  | 'navigate'
  | 'aiAct'
  | 'aiTap'
  | 'aiInput'
  | 'aiAssert'
  | 'aiQuery'
  | 'aiBoolean'
  | 'aiScroll'
  | 'aiKeyboardPress'
  | 'aiHover'
  | 'wait';

/** 测试步骤 */
export interface TestStep {
  id: string;
  type: StepType;
  target?: string;
  value?: string;
  assertion?: string;
  prompt?: string;
  url?: string;
  durationMs?: number;
}

/** 测试用例 */
export interface TestCase {
  id: string;
  name: string;
  description?: string;
  targetUrl: string;
  loginRequired: boolean;
  loginSteps?: TestStep[];
  steps: TestStep[];
  tags: string[];
  status: 'draft' | 'active' | 'archived';
  createdAt: string;
  updatedAt: string;
}

/** 测试套件 */
export interface TestSuite {
  id: string;
  name: string;
  description?: string;
  caseIds: string[];
  createdAt: string;
  updatedAt: string;
}

/** 执行配置 */
export interface RunConfig {
  headless: boolean;
  viewport: { width: number; height: number };
  aiModel?: string;
  timeoutMs: number;
}

/** 步骤执行结果 */
export interface StepRunResult {
  stepId: string;
  status: 'passed' | 'failed' | 'skipped';
  screenshotBase64?: string;
  errorMessage?: string;
  aiResponse?: string;
}

/** 单个用例的执行结果 */
export interface CaseRunResult {
  caseId: string;
  caseName: string;
  status: 'passed' | 'failed' | 'skipped';
  durationMs: number;
  stepResults: StepRunResult[];
  midsceneReportPath?: string;
  errorMessage?: string;
}

/** 执行记录 */
export interface TestRun {
  id: string;
  suiteId?: string;
  caseIds: string[];
  status: 'pending' | 'running' | 'completed' | 'failed';
  startTime: string;
  endTime?: string;
  config: RunConfig;
  results: CaseRunResult[];
}

/** 导入请求体 */
export interface ImportRequest {
  source: string;
  cases: Array<
    Omit<TestCase, 'id' | 'createdAt' | 'updatedAt' | 'status'> & { status?: TestCase['status'] }
  >;
}

/** 系统配置 */
export interface AppConfig {
  defaultRunConfig: RunConfig;
  targetUrls: string[];
}
```

- [ ] **Step 5: Install dependencies**

```bash
pnpm --filter @yq-workflow/e2e-platform add fastify @fastify/static @fastify/cors better-sqlite3 puppeteer @midscene/web zod
pnpm --filter @yq-workflow/e2e-platform add -D tsx @types/better-sqlite3 vite @vitejs/plugin-react react react-dom @types/react @types/react-dom tailwindcss postcss autoprefixer class-variance-authority clsx tailwind-merge lucide-react @radix-ui/react-dialog @radix-ui/react-dropdown-menu @radix-ui/react-label @radix-ui/react-slot @radix-ui/react-switch @radix-ui/react-tabs @radix-ui/react-toast @radix-ui/react-tooltip @tanstack/react-query react-router-dom
```

- [ ] **Step 6: Commit**

```bash
git add apps/e2e-platform/
git commit -m "feat(e2e-platform): scaffold package with shared types"
```

---

### Task 2: Database Layer

**Files:**
- Create: `apps/e2e-platform/server/env.ts`
- Create: `apps/e2e-platform/server/db/schema.ts`
- Create: `apps/e2e-platform/server/db/index.ts`
- Test: `apps/e2e-platform/test/db.test.ts`

**Interfaces:**
- Produces: `createDb(dbPath)` → `{ db: Database, close: () => void }`

- [ ] **Step 1: Create env.ts**

```typescript
export interface EnvConfig {
  port: number;
  dbPath: string;
  dataDir: string;
  midsceneModelApiKey?: string;
  midsceneModelName?: string;
  midsceneModelBaseUrl?: string;
  midsceneModelFamily?: string;
}

/**
 * Load environment configuration.
 */
export const loadEnv = (): EnvConfig => {
  const dataDir = process.env['E2E_DATA_DIR'] ?? './data';
  return {
    port: parseInt(process.env['PORT'] ?? '3001', 10),
    dbPath: process.env['E2E_DB_PATH'] ?? `${dataDir}/e2e-platform.db`,
    dataDir,
    midsceneModelApiKey: process.env['MIDSCENE_MODEL_API_KEY'],
    midsceneModelName: process.env['MIDSCENE_MODEL_NAME'],
    midsceneModelBaseUrl: process.env['MIDSCENE_MODEL_BASE_URL'],
    midsceneModelFamily: process.env['MIDSCENE_MODEL_FAMILY'],
  };
};
```

- [ ] **Step 2: Create schema.ts**

```typescript
import type { Database } from 'better-sqlite3';

/**
 * Create all tables if they don't exist.
 */
export const runMigrations = (db: Database): void => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS test_cases (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT,
      target_url TEXT NOT NULL,
      login_required INTEGER NOT NULL DEFAULT 0,
      login_steps TEXT,
      steps TEXT NOT NULL,
      tags TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'draft',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS test_suites (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT,
      case_ids TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS test_runs (
      id TEXT PRIMARY KEY,
      suite_id TEXT,
      case_ids TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      start_time TEXT NOT NULL,
      end_time TEXT,
      config TEXT NOT NULL,
      results TEXT NOT NULL DEFAULT '[]'
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
};
```

- [ ] **Step 3: Create db/index.ts**

```typescript
import Database from 'better-sqlite3';
import type { Database as DBType } from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { runMigrations } from './schema';

export interface DbHandle {
  db: DBType;
  close: () => void;
}

/**
 * Open (or create) a SQLite database and run migrations.
 */
export const createDb = (dbPath: string): DbHandle => {
  mkdirSync(dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  runMigrations(db);
  return { db, close: () => db.close() };
};
```

- [ ] **Step 4: Write tests**

Create `apps/e2e-platform/test/db.test.ts`:

```typescript
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createDb } from '../server/db/index';

const tmpDb = () => join(tmpdir(), `e2e-test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`);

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
  ).run('c1', 'Test', null, 'https://example.com', 0, '[]', '[]', 'draft', new Date().toISOString(), new Date().toISOString());
  const row = db.prepare('SELECT * FROM test_cases WHERE id = ?').get('c1') as { name: string };
  assert.equal(row.name, 'Test');
  close();
});
```

- [ ] **Step 5: Run tests**

Run: `pnpm --filter @yq-workflow/e2e-platform test`
Expected: PASS (3 tests)

- [ ] **Step 6: Commit**

```bash
git add apps/e2e-platform/server/env.ts apps/e2e-platform/server/db/ apps/e2e-platform/test/db.test.ts
git commit -m "feat(e2e-platform): add SQLite database layer with migrations"
```

---

### Task 3: Case CRUD Repository + Routes

**Files:**
- Create: `apps/e2e-platform/server/repositories/caseRepo.ts`
- Create: `apps/e2e-platform/server/routes/cases.ts`
- Test: `apps/e2e-platform/test/cases.test.ts`

**Interfaces:**
- Consumes: `createDb()` from Task 2, types from Task 1
- Produces: `createCaseRepo(db)` → case repository; `registerCaseRoutes(app, caseRepo)` → HTTP endpoints

- [ ] **Step 1: Create caseRepo.ts**

```typescript
import type { Database } from 'better-sqlite3';
import type { TestCase, TestStep } from '../../shared/types';
import { randomUUID } from 'node:crypto';

interface CaseRow {
  id: string;
  name: string;
  description: string | null;
  target_url: string;
  login_required: number;
  login_steps: string | null;
  steps: string;
  tags: string;
  status: string;
  created_at: string;
  updated_at: string;
}

const rowToCase = (row: CaseRow): TestCase => ({
  id: row.id,
  name: row.name,
  description: row.description ?? undefined,
  targetUrl: row.target_url,
  loginRequired: row.login_required === 1,
  loginSteps: row.login_steps ? (JSON.parse(row.login_steps) as TestStep[]) : undefined,
  steps: JSON.parse(row.steps) as TestStep[],
  tags: JSON.parse(row.tags) as string[],
  status: row.status as TestCase['status'],
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export interface CaseFilters {
  tag?: string;
  status?: string;
  search?: string;
}

/**
 * Case CRUD repository backed by SQLite.
 */
export const createCaseRepo = (db: Database) => ({
  list(filters: CaseFilters = {}): TestCase[] {
    let sql = 'SELECT * FROM test_cases WHERE 1=1';
    const params: string[] = [];
    if (filters.status && filters.status !== 'all') {
      sql += ' AND status = ?';
      params.push(filters.status);
    }
    if (filters.tag) {
      sql += ' AND tags LIKE ?';
      params.push(`%"${filters.tag}"%`);
    }
    if (filters.search) {
      sql += ' AND (name LIKE ? OR description LIKE ?)';
      params.push(`%${filters.search}%`, `%${filters.search}%`);
    }
    sql += ' ORDER BY updated_at DESC';
    return (db.prepare(sql).all(...params) as CaseRow[]).map(rowToCase);
  },

  getById(id: string): TestCase | undefined {
    const row = db.prepare('SELECT * FROM test_cases WHERE id = ?').get(id) as CaseRow | undefined;
    return row ? rowToCase(row) : undefined;
  },

  create(data: Omit<TestCase, 'id' | 'createdAt' | 'updatedAt'>): TestCase {
    const id = randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO test_cases (id, name, description, target_url, login_required, login_steps, steps, tags, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id, data.name, data.description ?? null, data.targetUrl,
      data.loginRequired ? 1 : 0,
      data.loginSteps ? JSON.stringify(data.loginSteps) : null,
      JSON.stringify(data.steps), JSON.stringify(data.tags),
      data.status ?? 'draft', now, now,
    );
    return this.getById(id)!;
  },

  update(id: string, data: Partial<Omit<TestCase, 'id' | 'createdAt'>>): TestCase | undefined {
    const existing = this.getById(id);
    if (!existing) return undefined;
    const updated: TestCase = { ...existing, ...data, id, updatedAt: new Date().toISOString() };
    db.prepare(
      `UPDATE test_cases SET name = ?, description = ?, target_url = ?, login_required = ?, login_steps = ?, steps = ?, tags = ?, status = ?, updated_at = ? WHERE id = ?`,
    ).run(
      updated.name, updated.description ?? null, updated.targetUrl,
      updated.loginRequired ? 1 : 0,
      updated.loginSteps ? JSON.stringify(updated.loginSteps) : null,
      JSON.stringify(updated.steps), JSON.stringify(updated.tags),
      updated.status, updated.updatedAt, id,
    );
    return this.getById(id);
  },

  delete(id: string): boolean {
    return db.prepare('DELETE FROM test_cases WHERE id = ?').run(id).changes > 0;
  },
});
```

- [ ] **Step 2: Create cases route**

```typescript
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { createCaseRepo } from '../repositories/caseRepo';

const stepSchema = z.object({
  id: z.string(),
  type: z.enum(['navigate', 'aiAct', 'aiTap', 'aiInput', 'aiAssert', 'aiQuery', 'aiBoolean', 'aiScroll', 'aiKeyboardPress', 'aiHover', 'wait']),
  target: z.string().optional(),
  value: z.string().optional(),
  assertion: z.string().optional(),
  prompt: z.string().optional(),
  url: z.string().optional(),
  durationMs: z.number().optional(),
});

const createCaseSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  targetUrl: z.string().url(),
  loginRequired: z.boolean().default(false),
  loginSteps: z.array(stepSchema).optional(),
  steps: z.array(stepSchema),
  tags: z.array(z.string()).default([]),
  status: z.enum(['draft', 'active', 'archived']).default('draft'),
});

const updateCaseSchema = createCaseSchema.partial();

/**
 * Register case CRUD routes.
 */
export const registerCaseRoutes = (
  app: FastifyInstance,
  caseRepo: ReturnType<typeof createCaseRepo>,
) => {
  app.get('/api/cases', async (req) => {
    const { tag, status, search } = req.query as Record<string, string | undefined>;
    return caseRepo.list({ tag, status, search });
  });

  app.get('/api/cases/:id', async (req, reply) => {
    const testCase = caseRepo.getById((req.params as { id: string }).id);
    if (!testCase) return reply.code(404).send({ error: 'not found' });
    return testCase;
  });

  app.post('/api/cases', async (req, reply) => {
    const parsed = createCaseSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    return reply.code(201).send(caseRepo.create(parsed.data));
  });

  app.put('/api/cases/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = updateCaseSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    const updated = caseRepo.update(id, parsed.data);
    if (!updated) return reply.code(404).send({ error: 'not found' });
    return updated;
  });

  app.delete('/api/cases/:id', async (req, reply) => {
    if (!caseRepo.delete((req.params as { id: string }).id))
      return reply.code(404).send({ error: 'not found' });
    return reply.code(204).send();
  });
};
```

- [ ] **Step 3: Write tests**

Create `apps/e2e-platform/test/cases.test.ts`:

```typescript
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
```

- [ ] **Step 4: Run tests**

Run: `pnpm --filter @yq-workflow/e2e-platform test`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/e2e-platform/server/repositories/ apps/e2e-platform/server/routes/cases.ts apps/e2e-platform/test/cases.test.ts
git commit -m "feat(e2e-platform): add test case CRUD routes with filtering"
```

---

### Task 4: Suite CRUD Repository + Routes

**Files:**
- Create: `apps/e2e-platform/server/repositories/suiteRepo.ts`
- Create: `apps/e2e-platform/server/routes/suites.ts`
- Test: `apps/e2e-platform/test/suites.test.ts`

**Interfaces:**
- Consumes: `createDb()` from Task 2
- Produces: `createSuiteRepo(db)`, `registerSuiteRoutes(app, suiteRepo)`

- [ ] **Step 1: Create suiteRepo.ts**

```typescript
import type { Database } from 'better-sqlite3';
import type { TestSuite } from '../../shared/types';
import { randomUUID } from 'node:crypto';

interface SuiteRow {
  id: string;
  name: string;
  description: string | null;
  case_ids: string;
  created_at: string;
  updated_at: string;
}

const rowToSuite = (row: SuiteRow): TestSuite => ({
  id: row.id,
  name: row.name,
  description: row.description ?? undefined,
  caseIds: JSON.parse(row.case_ids) as string[],
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

/**
 * Suite CRUD repository backed by SQLite.
 */
export const createSuiteRepo = (db: Database) => ({
  list(): TestSuite[] {
    return (db.prepare('SELECT * FROM test_suites ORDER BY updated_at DESC').all() as SuiteRow[]).map(rowToSuite);
  },

  getById(id: string): TestSuite | undefined {
    const row = db.prepare('SELECT * FROM test_suites WHERE id = ?').get(id) as SuiteRow | undefined;
    return row ? rowToSuite(row) : undefined;
  },

  create(data: Omit<TestSuite, 'id' | 'createdAt' | 'updatedAt'>): TestSuite {
    const id = randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      'INSERT INTO test_suites (id, name, description, case_ids, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(id, data.name, data.description ?? null, JSON.stringify(data.caseIds), now, now);
    return this.getById(id)!;
  },

  update(id: string, data: Partial<Omit<TestSuite, 'id' | 'createdAt'>>): TestSuite | undefined {
    const existing = this.getById(id);
    if (!existing) return undefined;
    const updated: TestSuite = { ...existing, ...data, id, updatedAt: new Date().toISOString() };
    db.prepare('UPDATE test_suites SET name = ?, description = ?, case_ids = ?, updated_at = ? WHERE id = ?')
      .run(updated.name, updated.description ?? null, JSON.stringify(updated.caseIds), updated.updatedAt, id);
    return this.getById(id);
  },

  delete(id: string): boolean {
    return db.prepare('DELETE FROM test_suites WHERE id = ?').run(id).changes > 0;
  },
});
```

- [ ] **Step 2: Create suites route**

```typescript
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { createSuiteRepo } from '../repositories/suiteRepo';

const createSuiteSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  caseIds: z.array(z.string()).default([]),
});
const updateSuiteSchema = createSuiteSchema.partial();

/**
 * Register suite CRUD routes.
 */
export const registerSuiteRoutes = (
  app: FastifyInstance,
  suiteRepo: ReturnType<typeof createSuiteRepo>,
) => {
  app.get('/api/suites', async () => suiteRepo.list());

  app.get('/api/suites/:id', async (req, reply) => {
    const suite = suiteRepo.getById((req.params as { id: string }).id);
    if (!suite) return reply.code(404).send({ error: 'not found' });
    return suite;
  });

  app.post('/api/suites', async (req, reply) => {
    const parsed = createSuiteSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    return reply.code(201).send(suiteRepo.create(parsed.data));
  });

  app.put('/api/suites/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = updateSuiteSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    const updated = suiteRepo.update(id, parsed.data);
    if (!updated) return reply.code(404).send({ error: 'not found' });
    return updated;
  });

  app.delete('/api/suites/:id', async (req, reply) => {
    if (!suiteRepo.delete((req.params as { id: string }).id))
      return reply.code(404).send({ error: 'not found' });
    return reply.code(204).send();
  });
};
```

- [ ] **Step 3: Write tests**

Create `apps/e2e-platform/test/suites.test.ts`:

```typescript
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
  const res = await app.inject({ method: 'POST', url: '/api/suites', body: { name: 'Smoke suite', caseIds: ['c1', 'c2'] } });
  assert.equal(res.statusCode, 201);
  assert.deepEqual(res.json().caseIds, ['c1', 'c2']);
  await app.close(); close();
});

test('GET /api/suites lists suites', async () => {
  const { app, close } = await setup();
  await app.inject({ method: 'POST', url: '/api/suites', body: { name: 'S1', caseIds: [] } });
  await app.inject({ method: 'POST', url: '/api/suites', body: { name: 'S2', caseIds: [] } });
  assert.equal((await app.inject({ method: 'GET', url: '/api/suites' })).json().length, 2);
  await app.close(); close();
});

test('PUT /api/suites/:id updates a suite', async () => {
  const { app, close } = await setup();
  const created = (await app.inject({ method: 'POST', url: '/api/suites', body: { name: 'S1', caseIds: [] } })).json();
  const res = await app.inject({ method: 'PUT', url: `/api/suites/${created.id}`, body: { name: 'Updated' } });
  assert.equal(res.json().name, 'Updated');
  await app.close(); close();
});

test('DELETE /api/suites/:id deletes a suite', async () => {
  const { app, close } = await setup();
  const created = (await app.inject({ method: 'POST', url: '/api/suites', body: { name: 'S1', caseIds: [] } })).json();
  const res = await app.inject({ method: 'DELETE', url: `/api/suites/${created.id}` });
  assert.equal(res.statusCode, 204);
  await app.close(); close();
});
```

- [ ] **Step 4: Run tests** — `pnpm --filter @yq-workflow/e2e-platform test` — Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/e2e-platform/server/repositories/suiteRepo.ts apps/e2e-platform/server/routes/suites.ts apps/e2e-platform/test/suites.test.ts
git commit -m "feat(e2e-platform): add test suite CRUD routes"
```

---

### Task 5: Import + Config Routes

**Files:**
- Create: `apps/e2e-platform/server/repositories/settingsRepo.ts`
- Create: `apps/e2e-platform/server/services/importer.ts`
- Create: `apps/e2e-platform/server/routes/import.ts`
- Create: `apps/e2e-platform/server/routes/config.ts`
- Test: `apps/e2e-platform/test/import.test.ts`

**Interfaces:**
- Consumes: `createCaseRepo` from Task 3
- Produces: `POST /api/import`, `GET/PUT /api/config`

- [ ] **Step 1: Create settingsRepo.ts**

```typescript
import type { Database } from 'better-sqlite3';
import type { AppConfig } from '../../shared/types';

const DEFAULT_CONFIG: AppConfig = {
  defaultRunConfig: {
    headless: true,
    viewport: { width: 1280, height: 800 },
    timeoutMs: 60000,
  },
  targetUrls: [],
};

/**
 * Key-value settings repository.
 */
export const createSettingsRepo = (db: Database) => ({
  getConfig(): AppConfig {
    const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get('config') as { value: string } | undefined;
    if (!row) return DEFAULT_CONFIG;
    return { ...DEFAULT_CONFIG, ...(JSON.parse(row.value) as Partial<AppConfig>) };
  },

  saveConfig(config: AppConfig): AppConfig {
    db.prepare(
      `INSERT INTO app_settings (key, value) VALUES ('config', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    ).run(JSON.stringify(config));
    return this.getConfig();
  },
});
```

- [ ] **Step 2: Create importer service**

```typescript
import type { createCaseRepo } from '../repositories/caseRepo';
import type { ImportRequest, TestCase } from '../../shared/types';

export interface ImportResult {
  imported: TestCase[];
  errors: Array<{ index: number; error: string }>;
}

/**
 * Import test cases from external AI-generated JSON.
 */
export const importCases = (
  caseRepo: ReturnType<typeof createCaseRepo>,
  data: ImportRequest,
): ImportResult => {
  const imported: TestCase[] = [];
  const errors: Array<{ index: number; error: string }> = [];

  data.cases.forEach((caseData, index) => {
    try {
      if (!caseData.name || !caseData.targetUrl || !caseData.steps) {
        throw new Error('Missing required fields: name, targetUrl, or steps');
      }
      imported.push(caseRepo.create({
        name: caseData.name,
        description: caseData.description,
        targetUrl: caseData.targetUrl,
        loginRequired: caseData.loginRequired ?? false,
        loginSteps: caseData.loginSteps,
        steps: caseData.steps,
        tags: caseData.tags ?? [],
        status: caseData.status ?? 'draft',
      }));
    } catch (e) {
      errors.push({ index, error: e instanceof Error ? e.message : String(e) });
    }
  });

  return { imported, errors };
};
```

- [ ] **Step 3: Create import route**

```typescript
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { createCaseRepo } from '../repositories/caseRepo';
import { importCases } from '../services/importer';

const stepSchema = z.object({
  id: z.string(),
  type: z.string(),
  target: z.string().optional(),
  value: z.string().optional(),
  assertion: z.string().optional(),
  prompt: z.string().optional(),
  url: z.string().optional(),
  durationMs: z.number().optional(),
});

const importSchema = z.object({
  source: z.string(),
  cases: z.array(z.object({
    name: z.string(),
    description: z.string().optional(),
    targetUrl: z.string(),
    loginRequired: z.boolean().optional(),
    loginSteps: z.array(stepSchema).optional(),
    steps: z.array(stepSchema),
    tags: z.array(z.string()).optional(),
    status: z.enum(['draft', 'active', 'archived']).optional(),
  })),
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
```

- [ ] **Step 4: Create config route**

```typescript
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
```

- [ ] **Step 5: Write tests**

Create `apps/e2e-platform/test/import.test.ts`:

```typescript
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
  const { db, close } = createDb(join(tmpdir(), `e2e-imp-${Date.now()}-${Math.random().toString(36).slice(2)}.db`));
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
  const res = await app.inject({ method: 'POST', url: '/api/import', body: {
    source: 'openapi',
    cases: [{ name: 'Login test', targetUrl: 'https://app.example.com/login', steps: [
      { id: 's1', type: 'aiInput', target: 'username', value: 'user' },
      { id: 's2', type: 'aiTap', target: 'login button' },
    ]}],
  }});
  assert.equal(res.statusCode, 201);
  assert.equal(res.json().imported.length, 1);
  assert.equal(res.json().errors.length, 0);
  await app.close(); close();
});

test('GET /api/config returns default config', async () => {
  const { app, close } = await setup();
  const res = await app.inject({ method: 'GET', url: '/api/config' });
  assert.equal(res.json().defaultRunConfig.headless, true);
  await app.close(); close();
});

test('PUT /api/config saves config', async () => {
  const { app, close } = await setup();
  const res = await app.inject({ method: 'PUT', url: '/api/config', body: {
    defaultRunConfig: { headless: false, viewport: { width: 1920, height: 1080 }, timeoutMs: 120000 },
    targetUrls: ['https://app.example.com'],
  }});
  assert.equal(res.json().defaultRunConfig.headless, false);
  await app.close(); close();
});
```

- [ ] **Step 6: Run tests** — `pnpm --filter @yq-workflow/e2e-platform test` — Expected: PASS

- [ ] **Step 7: Commit**

```bash
git add apps/e2e-platform/server/repositories/settingsRepo.ts apps/e2e-platform/server/services/importer.ts apps/e2e-platform/server/routes/import.ts apps/e2e-platform/server/routes/config.ts apps/e2e-platform/test/import.test.ts
git commit -m "feat(e2e-platform): add import and config routes"
```

---

### Task 6: Midscene Runner Service

**Files:**
- Create: `apps/e2e-platform/server/services/runner.ts`
- Test: `apps/e2e-platform/test/runner.test.ts`

**Interfaces:**
- Consumes: `TestCase`, `RunConfig` from `shared/types`
- Produces: `runCase(testCase, config, callbacks)` → `Promise<CaseRunResult>` — called by Task 7's runs route

- [ ] **Step 1: Create runner.ts**

```typescript
import puppeteer from 'puppeteer';
import type { Browser, Page } from 'puppeteer';
import type { TestCase, TestStep, RunConfig, CaseRunResult, StepRunResult } from '../../shared/types';

export interface RunnerCallbacks {
  onStepStart?: (step: TestStep, index: number, total: number) => void;
  onStepEnd?: (step: TestStep, result: StepRunResult) => void;
  onCaseEnd?: (result: CaseRunResult) => void;
}

/**
 * Map a TestStep to Midscene / Puppeteer API call.
 */
async function executeStep(
  agent: InstanceType<typeof (await import('@midscene/web/puppeteer')).PuppeteerAgent>,
  page: Page,
  step: TestStep,
): Promise<string | undefined> {
  switch (step.type) {
    case 'navigate':
      await page.goto(step.url!);
      return undefined;
    case 'aiAct':
      await agent.aiAct(step.prompt!);
      return undefined;
    case 'aiTap':
      await agent.aiTap(step.target!);
      return undefined;
    case 'aiInput':
      await agent.aiInput(step.target!, { value: step.value! });
      return undefined;
    case 'aiAssert':
      await agent.aiAssert(step.assertion!);
      return undefined;
    case 'aiQuery':
      return JSON.stringify(await agent.aiQuery<string>(step.prompt!));
    case 'aiBoolean': {
      const result = await agent.aiBoolean(step.assertion!);
      if (!result) throw new Error(`Assertion failed: ${step.assertion}`);
      return String(result);
    }
    case 'aiScroll':
      await agent.aiScroll(step.target, { direction: 'down' });
      return undefined;
    case 'aiKeyboardPress':
      await agent.aiKeyboardPress(step.target!, { keyName: step.value! });
      return undefined;
    case 'aiHover':
      await agent.aiHover(step.target!);
      return undefined;
    case 'wait':
      await new Promise((r) => setTimeout(r, step.durationMs ?? 1000));
      return undefined;
    default:
      throw new Error(`Unknown step type: ${step.type}`);
  }
}

/**
 * Execute a single test case using Midscene + Puppeteer.
 */
export const runCase = async (
  testCase: TestCase,
  config: RunConfig,
  callbacks: RunnerCallbacks = {},
): Promise<CaseRunResult> => {
  const { PuppeteerAgent } = await import('@midscene/web/puppeteer');
  const browser: Browser = await puppeteer.launch({
    headless: config.headless,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: config.viewport.width, height: config.viewport.height, deviceScaleFactor: 1 });

  const reportFileName = `report-${testCase.id}-${Date.now()}`;
  const agent = new PuppeteerAgent(page, { generateReport: true, reportFileName });

  const allSteps: TestStep[] = [...(testCase.loginSteps ?? []), ...testCase.steps];
  const stepResults: StepRunResult[] = [];
  const startTime = Date.now();
  let caseFailed = false;
  let errorMessage: string | undefined;

  for (let i = 0; i < allSteps.length; i++) {
    const step = allSteps[i]!;
    callbacks.onStepStart?.(step, i, allSteps.length);
    try {
      const aiResponse = await executeStep(agent, page, step);
      const screenshot = (await page.screenshot({ encoding: 'base64' })) as string;
      const result: StepRunResult = { stepId: step.id, status: 'passed', screenshotBase64: screenshot, aiResponse };
      stepResults.push(result);
      callbacks.onStepEnd?.(step, result);
    } catch (e) {
      caseFailed = true;
      errorMessage = e instanceof Error ? e.message : String(e);
      let screenshotBase64: string | undefined;
      try { screenshotBase64 = (await page.screenshot({ encoding: 'base64' })) as string; } catch {}
      const result: StepRunResult = { stepId: step.id, status: 'failed', screenshotBase64, errorMessage };
      stepResults.push(result);
      callbacks.onStepEnd?.(step, result);
      break;
    }
  }

  for (let i = stepResults.length; i < allSteps.length; i++) {
    stepResults.push({ stepId: allSteps[i]!.id, status: 'skipped' });
  }

  await agent.destroy();
  await browser.close();

  const caseResult: CaseRunResult = {
    caseId: testCase.id, caseName: testCase.name,
    status: caseFailed ? 'failed' : 'passed',
    durationMs: Date.now() - startTime, stepResults,
    midsceneReportPath: reportFileName, errorMessage,
  };
  callbacks.onCaseEnd?.(caseResult);
  return caseResult;
};
```

- [ ] **Step 2: Write test (logic without browser)**

Create `apps/e2e-platform/test/runner.test.ts`:

```typescript
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import type { TestStep, StepRunResult, CaseRunResult } from '../shared/types';

// Test result aggregation logic (mirrors runner.ts shaping)
const aggregateResults = (
  stepResults: StepRunResult[],
  allSteps: TestStep[],
  caseId: string,
  caseName: string,
  errorMessage?: string,
): CaseRunResult => {
  const caseFailed = stepResults.some((r) => r.status === 'failed');
  for (let i = stepResults.length; i < allSteps.length; i++) {
    stepResults.push({ stepId: allSteps[i]!.id, status: 'skipped' });
  }
  return {
    caseId, caseName,
    status: caseFailed ? 'failed' : 'passed',
    durationMs: 100, stepResults, errorMessage,
  };
};

test('aggregateResults marks passed when all steps pass', () => {
  const steps: TestStep[] = [{ id: 's1', type: 'navigate', url: 'https://x.com' }];
  const result = aggregateResults([{ stepId: 's1', status: 'passed' }], steps, 'c1', 'T');
  assert.equal(result.status, 'passed');
});

test('aggregateResults marks failed with skipped padding', () => {
  const steps: TestStep[] = [
    { id: 's1', type: 'wait', durationMs: 1 },
    { id: 's2', type: 'wait', durationMs: 1 },
    { id: 's3', type: 'wait', durationMs: 1 },
  ];
  const result = aggregateResults(
    [{ stepId: 's1', status: 'passed' }, { stepId: 's2', status: 'failed', errorMessage: 'err' }],
    steps, 'c1', 'T', 'err',
  );
  assert.equal(result.status, 'failed');
  assert.equal(result.stepResults.length, 3);
  assert.equal(result.stepResults[2]!.status, 'skipped');
});
```

- [ ] **Step 3: Run tests** — `pnpm --filter @yq-workflow/e2e-platform test` — Expected: PASS

- [ ] **Step 4: Commit**

```bash
git add apps/e2e-platform/server/services/runner.ts apps/e2e-platform/test/runner.test.ts
git commit -m "feat(e2e-platform): add Midscene runner service with step mapping"
```

---

### Task 7: Runs Route + SSE Stream

**Files:**
- Create: `apps/e2e-platform/server/repositories/runRepo.ts`
- Create: `apps/e2e-platform/server/routes/runs.ts`
- Test: `apps/e2e-platform/test/runs.test.ts`

**Interfaces:**
- Consumes: `createCaseRepo` from Task 3, `createSettingsRepo` from Task 5, `runCase` from Task 6
- Produces: `POST /api/runs`, `GET /api/runs`, `GET /api/runs/:id`, `GET /api/runs/:id/stream`, `GET /api/runs/:id/report`

- [ ] **Step 1: Create runRepo.ts**

```typescript
import type { Database } from 'better-sqlite3';
import type { TestRun, CaseRunResult, RunConfig } from '../../shared/types';
import { randomUUID } from 'node:crypto';

interface RunRow {
  id: string; suite_id: string | null; case_ids: string; status: string;
  start_time: string; end_time: string | null; config: string; results: string;
}

const rowToRun = (row: RunRow): TestRun => ({
  id: row.id, suiteId: row.suite_id ?? undefined,
  caseIds: JSON.parse(row.case_ids), status: row.status as TestRun['status'],
  startTime: row.start_time, endTime: row.end_time ?? undefined,
  config: JSON.parse(row.config) as RunConfig,
  results: JSON.parse(row.results) as CaseRunResult[],
});

/**
 * Run repository backed by SQLite.
 */
export const createRunRepo = (db: Database) => ({
  list(): TestRun[] {
    return (db.prepare('SELECT * FROM test_runs ORDER BY start_time DESC').all() as RunRow[]).map(rowToRun);
  },
  getById(id: string): TestRun | undefined {
    const row = db.prepare('SELECT * FROM test_runs WHERE id = ?').get(id) as RunRow | undefined;
    return row ? rowToRun(row) : undefined;
  },
  create(data: { caseIds: string[]; config: RunConfig; suiteId?: string }): TestRun {
    const id = randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO test_runs (id, suite_id, case_ids, status, start_time, end_time, config, results) VALUES (?, ?, ?, 'pending', ?, NULL, ?, '[]')`,
    ).run(id, data.suiteId ?? null, JSON.stringify(data.caseIds), now, JSON.stringify(data.config));
    return this.getById(id)!;
  },
  updateStatus(id: string, status: TestRun['status'], results?: CaseRunResult[]): void {
    if (results) {
      const endTime = status === 'completed' || status === 'failed' ? new Date().toISOString() : null;
      db.prepare('UPDATE test_runs SET status = ?, results = ?, end_time = COALESCE(?, end_time) WHERE id = ?')
        .run(status, JSON.stringify(results), endTime, id);
    } else {
      db.prepare('UPDATE test_runs SET status = ? WHERE id = ?').run(status, id);
    }
  },
  appendResult(id: string, result: CaseRunResult): TestRun | undefined {
    const run = this.getById(id);
    if (!run) return undefined;
    run.results.push(result);
    db.prepare('UPDATE test_runs SET results = ? WHERE id = ?').run(JSON.stringify(run.results), id);
    return this.getById(id);
  },
});
```

- [ ] **Step 2: Create runs route** (see full code in spec — includes SSE polling and report serving)

```typescript
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import type { createRunRepo } from '../repositories/runRepo';
import type { createCaseRepo } from '../repositories/caseRepo';
import type { createSettingsRepo } from '../repositories/settingsRepo';
import { runCase } from '../services/runner';

const createRunSchema = z.object({
  caseIds: z.array(z.string()).min(1),
  config: z.object({
    headless: z.boolean().optional(),
    viewport: z.object({ width: z.number(), height: z.number() }).optional(),
    aiModel: z.string().optional(),
    timeoutMs: z.number().optional(),
  }).optional(),
});

/**
 * Register run routes: create, list, detail, SSE stream, report.
 */
export const registerRunRoutes = (
  app: FastifyInstance,
  repos: {
    runRepo: ReturnType<typeof createRunRepo>;
    caseRepo: ReturnType<typeof createCaseRepo>;
    settingsRepo: ReturnType<typeof createSettingsRepo>;
  },
  dataDir: string,
) => {
  const { runRepo, caseRepo, settingsRepo } = repos;

  app.get('/api/runs', async () => runRepo.list());

  app.get('/api/runs/:id', async (req, reply) => {
    const run = runRepo.getById((req.params as { id: string }).id);
    if (!run) return reply.code(404).send({ error: 'not found' });
    return run;
  });

  app.post('/api/runs', async (req, reply) => {
    const parsed = createRunSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    const appConfig = settingsRepo.getConfig();
    const config = {
      headless: parsed.data.config?.headless ?? appConfig.defaultRunConfig.headless,
      viewport: parsed.data.config?.viewport ?? appConfig.defaultRunConfig.viewport,
      timeoutMs: parsed.data.config?.timeoutMs ?? appConfig.defaultRunConfig.timeoutMs,
      aiModel: parsed.data.config?.aiModel ?? appConfig.defaultRunConfig.aiModel,
    };
    const run = runRepo.create({ caseIds: parsed.data.caseIds, config });

    // Async execution
    const executeRun = async () => {
      runRepo.updateStatus(run.id, 'running');
      for (const caseId of run.caseIds) {
        const testCase = caseRepo.getById(caseId);
        if (!testCase) continue;
        try {
          const result = await runCase(testCase, config);
          runRepo.appendResult(run.id, result);
        } catch (e) {
          runRepo.appendResult(run.id, {
            caseId, caseName: testCase.name, status: 'failed', durationMs: 0,
            stepResults: [], errorMessage: e instanceof Error ? e.message : String(e),
          });
        }
      }
      const updated = runRepo.getById(run.id);
      const allPassed = updated?.results.every((r) => r.status === 'passed') ?? false;
      runRepo.updateStatus(run.id, allPassed ? 'completed' : 'failed', updated?.results);
    };
    executeRun().catch(() => runRepo.updateStatus(run.id, 'failed'));
    return reply.code(202).send(run);
  });

  app.get('/api/runs/:id/stream', async (req, reply) => {
    const runId = (req.params as { id: string }).id;
    const run = runRepo.getById(runId);
    if (!run) return reply.code(404).send({ error: 'not found' });
    reply.raw.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    const sendEvent = (event: string, data: unknown) => {
      reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    sendEvent('run:start', { runId, caseIds: run.caseIds });
    const interval = setInterval(() => {
      const current = runRepo.getById(runId);
      if (!current) { clearInterval(interval); reply.raw.end(); return; }
      sendEvent('run:progress', { status: current.status, resultsCount: current.results.length, results: current.results });
      if (current.status === 'completed' || current.status === 'failed') {
        sendEvent('run:end', current);
        clearInterval(interval);
        reply.raw.end();
      }
    }, 1000);
    req.raw.on('close', () => clearInterval(interval));
  });

  app.get('/api/runs/:id/report', async (req, reply) => {
    const run = runRepo.getById((req.params as { id: string }).id);
    if (!run) return reply.code(404).send({ error: 'not found' });
    for (const result of run.results) {
      if (result.midsceneReportPath) {
        try {
          const reportPath = join(dataDir, 'midscene_run', 'report', `${result.midsceneReportPath}.html`);
          reply.type('text/html');
          return await readFile(reportPath, 'utf-8');
        } catch {}
      }
    }
    return reply.code(404).send({ error: 'no report available' });
  });
};
```

- [ ] **Step 3: Write tests**

Create `apps/e2e-platform/test/runs.test.ts`:

```typescript
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Fastify from 'fastify';
import { createDb } from '../server/db/index';
import { createCaseRepo } from '../server/repositories/caseRepo';
import { createRunRepo } from '../server/repositories/runRepo';
import { createSettingsRepo } from '../server/repositories/settingsRepo';
import { registerRunRoutes } from '../server/routes/runs';

const setup = async () => {
  const dataDir = join(tmpdir(), `e2e-runs-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const { db, close } = createDb(join(dataDir, 'test.db'));
  const caseRepo = createCaseRepo(db);
  const runRepo = createRunRepo(db);
  const settingsRepo = createSettingsRepo(db);
  const app = Fastify();
  registerRunRoutes(app, { runRepo, caseRepo, settingsRepo }, dataDir);
  await app.ready();
  return { app, caseRepo, close };
};

test('GET /api/runs returns empty list', async () => {
  const { app, close } = await setup();
  assert.deepEqual((await app.inject({ method: 'GET', url: '/api/runs' })).json(), []);
  await app.close(); close();
});

test('GET /api/runs/:id returns 404', async () => {
  const { app, close } = await setup();
  assert.equal((await app.inject({ method: 'GET', url: '/api/runs/xxx' })).statusCode, 404);
  await app.close(); close();
});

test('POST /api/runs validates caseIds', async () => {
  const { app, close } = await setup();
  assert.equal((await app.inject({ method: 'POST', url: '/api/runs', body: {} })).statusCode, 400);
  await app.close(); close();
});

test('POST /api/runs creates a run with 202', async () => {
  const { app, caseRepo, close } = await setup();
  const tc = caseRepo.create({ name: 'T', targetUrl: 'https://example.com', loginRequired: false, steps: [{ id: 's1', type: 'wait', durationMs: 10 }], tags: [] });
  const res = await app.inject({ method: 'POST', url: '/api/runs', body: { caseIds: [tc.id] } });
  assert.equal(res.statusCode, 202);
  assert.equal(res.json().status, 'pending');
  await app.close(); close();
});

test('GET /api/runs/:id/report returns 404 when no report', async () => {
  const { app, caseRepo, close } = await setup();
  const tc = caseRepo.create({ name: 'T', targetUrl: 'https://example.com', loginRequired: false, steps: [{ id: 's1', type: 'wait', durationMs: 10 }], tags: [] });
  const run = (await app.inject({ method: 'POST', url: '/api/runs', body: { caseIds: [tc.id] } })).json();
  assert.equal((await app.inject({ method: 'GET', url: `/api/runs/${run.id}/report` })).statusCode, 404);
  await app.close(); close();
});
```

- [ ] **Step 4: Run tests** — `pnpm --filter @yq-workflow/e2e-platform test` — Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/e2e-platform/server/repositories/runRepo.ts apps/e2e-platform/server/routes/runs.ts apps/e2e-platform/test/runs.test.ts
git commit -m "feat(e2e-platform): add run routes with async execution and SSE"
```

---

### Task 8: Server Entry — Wire Everything

**Files:**
- Create: `apps/e2e-platform/server/index.ts`

- [ ] **Step 1: Create index.ts**

```typescript
import Fastify from 'fastify';
import { fastifyStatic } from '@fastify/static';
import { fastifyCors } from '@fastify/cors';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { loadEnv } from './env';
import { createDb } from './db';
import { createCaseRepo } from './repositories/caseRepo';
import { createSuiteRepo } from './repositories/suiteRepo';
import { createRunRepo } from './repositories/runRepo';
import { createSettingsRepo } from './repositories/settingsRepo';
import { registerCaseRoutes } from './routes/cases';
import { registerSuiteRoutes } from './routes/suites';
import { registerRunRoutes } from './routes/runs';
import { registerImportRoute } from './routes/import';
import { registerConfigRoutes } from './routes/config';

const __dirname = dirname(fileURLToPath(import.meta.url));

const start = async () => {
  const env = loadEnv();
  const { db, close } = createDb(env.dbPath);
  const caseRepo = createCaseRepo(db);
  const suiteRepo = createSuiteRepo(db);
  const runRepo = createRunRepo(db);
  const settingsRepo = createSettingsRepo(db);

  const app = Fastify({ logger: true });
  await app.register(fastifyCors, { origin: true });

  app.get('/healthz', async () => ({ status: 'ok' }));
  registerCaseRoutes(app, caseRepo);
  registerSuiteRoutes(app, suiteRepo);
  registerRunRoutes(app, { runRepo, caseRepo, settingsRepo }, env.dataDir);
  registerImportRoute(app, caseRepo);
  registerConfigRoutes(app, settingsRepo);

  const webDist = join(__dirname, '..', 'web');
  if (existsSync(webDist)) {
    await app.register(fastifyStatic, { root: webDist, prefix: '/', wildcard: false });
    app.setNotFoundHandler(async (req, reply) => {
      if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'not found' });
      return reply.sendFile('index.html');
    });
  }

  try {
    await app.listen({ port: env.port, host: '0.0.0.0' });
    console.log(`e2e-platform listening on :${env.port}`);
  } catch (e) {
    console.error(e);
    close();
    process.exit(1);
  }
};

start();
```

- [ ] **Step 2: Typecheck** — `pnpm --filter @yq-workflow/e2e-platform typecheck` — Expected: PASS

- [ ] **Step 3: Commit**

```bash
git add apps/e2e-platform/server/index.ts
git commit -m "feat(e2e-platform): wire all routes into Fastify server entry"
```

---

### Task 9: Frontend Scaffold — Vite + Tailwind + API Client

**Files:**
- Create: `apps/e2e-platform/web/vite.config.ts`
- Create: `apps/e2e-platform/web/index.html`
- Create: `apps/e2e-platform/web/tailwind.config.ts`
- Create: `apps/e2e-platform/web/postcss.config.js`
- Create: `apps/e2e-platform/web/src/styles/globals.css`
- Create: `apps/e2e-platform/web/src/lib/utils.ts`
- Create: `apps/e2e-platform/web/src/lib/types.ts`
- Create: `apps/e2e-platform/web/src/lib/api.ts`
- Create: `apps/e2e-platform/web/src/main.tsx`

- [ ] **Step 1: Create vite.config.ts**

```typescript
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

export default defineConfig({
  plugins: [react()],
  root: resolve(__dirname),
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
      '@shared': resolve(__dirname, '..', 'shared'),
    },
  },
  build: {
    outDir: resolve(__dirname, '..', 'dist', 'web'),
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:3001' },
  },
});
```

- [ ] **Step 2: Create index.html, tailwind.config.ts, postcss.config.js**

`web/index.html`:
```html
<!DOCTYPE html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>E2E 测试管理平台</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

`web/tailwind.config.ts`:
```typescript
import type { Config } from 'tailwindcss';

export default {
  darkMode: ['class'],
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        border: 'hsl(var(--border))',
        input: 'hsl(var(--input))',
        ring: 'hsl(var(--ring))',
        background: 'hsl(var(--background))',
        foreground: 'hsl(var(--foreground))',
        primary: { DEFAULT: 'hsl(var(--primary))', foreground: 'hsl(var(--primary-foreground))' },
        secondary: { DEFAULT: 'hsl(var(--secondary))', foreground: 'hsl(var(--secondary-foreground))' },
        destructive: { DEFAULT: 'hsl(var(--destructive))', foreground: 'hsl(var(--destructive-foreground))' },
        muted: { DEFAULT: 'hsl(var(--muted))', foreground: 'hsl(var(--muted-foreground))' },
        accent: { DEFAULT: 'hsl(var(--accent))', foreground: 'hsl(var(--accent-foreground))' },
        card: { DEFAULT: 'hsl(var(--card))', foreground: 'hsl(var(--card-foreground))' },
      },
      borderRadius: { lg: 'var(--radius)', md: 'calc(var(--radius) - 2px)', sm: 'calc(var(--radius) - 4px)' },
    },
  },
  plugins: [],
} satisfies Config;
```

`web/postcss.config.js`:
```javascript
export default { plugins: { tailwindcss: {}, autoprefixer: {} } };
```

- [ ] **Step 3: Create globals.css with shadcn theme variables**

```css
@tailwind base;
@tailwind components;
@tailwind utilities;

@layer base {
  :root {
    --background: 0 0% 100%; --foreground: 222.2 84% 4.9%;
    --card: 0 0% 100%; --card-foreground: 222.2 84% 4.9%;
    --primary: 222.2 47.4% 11.2%; --primary-foreground: 210 40% 98%;
    --secondary: 210 40% 96.1%; --secondary-foreground: 222.2 47.4% 11.2%;
    --muted: 210 40% 96.1%; --muted-foreground: 215.4 16.3% 46.9%;
    --accent: 210 40% 96.1%; --accent-foreground: 222.2 47.4% 11.2%;
    --destructive: 0 84.2% 60.2%; --destructive-foreground: 210 40% 98%;
    --border: 214.3 31.8% 91.4%; --input: 214.3 31.8% 91.4%;
    --ring: 222.2 84% 4.9%; --radius: 0.5rem;
  }
  .dark {
    --background: 222.2 84% 4.9%; --foreground: 210 40% 98%;
    --card: 222.2 84% 4.9%; --card-foreground: 210 40% 98%;
    --primary: 210 40% 98%; --primary-foreground: 222.2 47.4% 11.2%;
    --secondary: 217.2 32.6% 17.5%; --secondary-foreground: 210 40% 98%;
    --muted: 217.2 32.6% 17.5%; --muted-foreground: 215 20.2% 65.1%;
    --accent: 217.2 32.6% 17.5%; --accent-foreground: 210 40% 98%;
    --destructive: 0 62.8% 30.6%; --destructive-foreground: 210 40% 98%;
    --border: 217.2 32.6% 17.5%; --input: 217.2 32.6% 17.5%;
    --ring: 212.7 26.8% 83.9%;
  }
}

@layer base {
  * { @apply border-border; }
  body { @apply bg-background text-foreground; }
}
```

- [ ] **Step 4: Create lib/utils.ts, lib/types.ts**

`web/src/lib/utils.ts`:
```typescript
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));
```

`web/src/lib/types.ts`:
```typescript
export type { StepType, TestStep, TestCase, TestSuite, RunConfig, StepRunResult, CaseRunResult, TestRun, ImportRequest, AppConfig } from '@shared/types';
```

- [ ] **Step 5: Create lib/api.ts**

```typescript
import type { TestCase, TestSuite, TestRun, AppConfig, ImportRequest } from './types';

const api = {
  async getCases(params?: { tag?: string; status?: string; search?: string }): Promise<TestCase[]> {
    const query = new URLSearchParams();
    if (params?.tag) query.set('tag', params.tag);
    if (params?.status) query.set('status', params.status);
    if (params?.search) query.set('search', params.search);
    return (await fetch(`/api/cases?${query}`)).json();
  },
  async getCase(id: string): Promise<TestCase> { return (await fetch(`/api/cases/${id}`)).json(); },
  async createCase(data: Omit<TestCase, 'id' | 'createdAt' | 'updatedAt'>): Promise<TestCase> {
    return (await fetch('/api/cases', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })).json();
  },
  async updateCase(id: string, data: Partial<Omit<TestCase, 'id' | 'createdAt'>>): Promise<TestCase> {
    return (await fetch(`/api/cases/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })).json();
  },
  async deleteCase(id: string): Promise<void> { await fetch(`/api/cases/${id}`, { method: 'DELETE' }); },
  async getSuites(): Promise<TestSuite[]> { return (await fetch('/api/suites')).json(); },
  async createSuite(data: Omit<TestSuite, 'id' | 'createdAt' | 'updatedAt'>): Promise<TestSuite> {
    return (await fetch('/api/suites', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })).json();
  },
  async updateSuite(id: string, data: Partial<Omit<TestSuite, 'id' | 'createdAt'>>): Promise<TestSuite> {
    return (await fetch(`/api/suites/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })).json();
  },
  async deleteSuite(id: string): Promise<void> { await fetch(`/api/suites/${id}`, { method: 'DELETE' }); },
  async getRuns(): Promise<TestRun[]> { return (await fetch('/api/runs')).json(); },
  async getRun(id: string): Promise<TestRun> { return (await fetch(`/api/runs/${id}`)).json(); },
  async createRun(caseIds: string[], config?: Record<string, unknown>): Promise<TestRun> {
    return (await fetch('/api/runs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ caseIds, config }) })).json();
  },
  subscribeRunStream(runId: string, onEvent: (event: string, data: unknown) => void): EventSource {
    const es = new EventSource(`/api/runs/${runId}/stream`);
    es.addEventListener('run:start', (e) => onEvent('run:start', JSON.parse((e as MessageEvent).data)));
    es.addEventListener('run:progress', (e) => onEvent('run:progress', JSON.parse((e as MessageEvent).data)));
    es.addEventListener('run:end', (e) => onEvent('run:end', JSON.parse((e as MessageEvent).data)));
    return es;
  },
  async importCases(data: ImportRequest): Promise<{ imported: TestCase[]; errors: Array<{ index: number; error: string }> }> {
    return (await fetch('/api/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })).json();
  },
  async getConfig(): Promise<AppConfig> { return (await fetch('/api/config')).json(); },
  async saveConfig(config: AppConfig): Promise<AppConfig> {
    return (await fetch('/api/config', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(config) })).json();
  },
};

export { api };
```

- [ ] **Step 6: Create main.tsx**

```tsx
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App';
import './styles/globals.css';

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1 } } });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
```

- [ ] **Step 7: Commit**

```bash
git add apps/e2e-platform/web/
git commit -m "feat(e2e-platform): scaffold frontend with Vite, Tailwind, API client"
```

---

### Task 10: shadcn/ui Base Components

**Files:**
- Create: `apps/e2e-platform/web/components.json`
- Create: `apps/e2e-platform/web/src/components/ui/button.tsx`
- Create: `apps/e2e-platform/web/src/components/ui/card.tsx`
- Create: `apps/e2e-platform/web/src/components/ui/input.tsx`
- Create: `apps/e2e-platform/web/src/components/ui/label.tsx`
- Create: `apps/e2e-platform/web/src/components/ui/badge.tsx`
- Create: `apps/e2e-platform/web/src/components/ui/table.tsx`
- Create: `apps/e2e-platform/web/src/components/ui/dialog.tsx`
- Create: `apps/e2e-platform/web/src/components/ui/textarea.tsx`
- Create: `apps/e2e-platform/web/src/components/ui/switch.tsx`
- Create: `apps/e2e-platform/web/src/components/ui/tabs.tsx`

- [ ] **Step 1: Use `npx shadcn@latest init` and add components**

The fastest way is to use the shadcn CLI to generate components. Run from `apps/e2e-platform/web/`:

```bash
cd apps/e2e-platform/web
npx shadcn@latest init -d
npx shadcn@latest add button card input label badge table dialog textarea switch tabs
```

This will create `components.json` and all component files under `src/components/ui/`.

Alternatively, manually create each component file using the standard shadcn/ui templates (Radix + Tailwind + cn utility). Each component is a standard shadcn/ui component — no customization needed.

- [ ] **Step 2: Verify components exist**

Check that these files exist:
- `src/components/ui/button.tsx`
- `src/components/ui/card.tsx`
- `src/components/ui/input.tsx`
- `src/components/ui/label.tsx`
- `src/components/ui/badge.tsx`
- `src/components/ui/table.tsx`
- `src/components/ui/dialog.tsx`
- `src/components/ui/textarea.tsx`
- `src/components/ui/switch.tsx`
- `src/components/ui/tabs.tsx`

- [ ] **Step 3: Commit**

```bash
git add apps/e2e-platform/web/src/components/ apps/e2e-platform/web/components.json
git commit -m "feat(e2e-platform): add shadcn/ui base components"
```

---

### Task 11: App Layout + Routing + All Pages

**Files:**
- Create: `apps/e2e-platform/web/src/App.tsx`
- Create: `apps/e2e-platform/web/src/pages/CaseList.tsx`
- Create: `apps/e2e-platform/web/src/pages/CaseEditor.tsx`
- Create: `apps/e2e-platform/web/src/pages/SuiteList.tsx`
- Create: `apps/e2e-platform/web/src/pages/RunList.tsx`
- Create: `apps/e2e-platform/web/src/pages/RunDetail.tsx`
- Create: `apps/e2e-platform/web/src/pages/Import.tsx`
- Create: `apps/e2e-platform/web/src/pages/Settings.tsx`

**Interfaces:**
- Consumes: `api` client from Task 9, UI components from Task 10, types from Task 9
- Produces: complete frontend SPA

This task creates all page components. Each page uses React Query for data fetching and shadcn/ui components for UI. The code for each page is detailed in the spec document (`docs/superpowers/specs/2026-07-16-e2e-platform-design.md`).

Key page implementations:

- **App.tsx**: Sidebar layout + React Router routes
- **CaseList.tsx**: Table of cases with filter/delete/navigate-to-editor
- **CaseEditor.tsx**: Step editor with left panel (draggable step list) + right panel (step detail form) + JSON toggle
- **SuiteList.tsx**: Card grid of suites with create/delete dialog
- **RunList.tsx**: Table of runs with pass/fail counts and navigation to detail
- **RunDetail.tsx**: Per-case results with step screenshots and Midscene report link
- **Import.tsx**: JSON textarea + import button + result display
- **Settings.tsx**: Default run config form (headless, viewport, timeout)

- [ ] **Step 1: Create App.tsx**

```tsx
import { NavLink, Route, Routes } from 'react-router-dom';
import { CaseList } from './pages/CaseList';
import { CaseEditor } from './pages/CaseEditor';
import { SuiteList } from './pages/SuiteList';
import { RunList } from './pages/RunList';
import { RunDetail } from './pages/RunDetail';
import { Import } from './pages/Import';
import { Settings } from './pages/Settings';
import { cn } from './lib/utils';

const navItems = [
  { to: '/cases', label: '用例管理' },
  { to: '/suites', label: '测试套件' },
  { to: '/runs', label: '执行历史' },
  { to: '/import', label: '导入' },
  { to: '/settings', label: '设置' },
];

export const App = () => (
  <div className="flex h-screen">
    <aside className="flex w-56 flex-col border-r bg-muted/30">
      <div className="flex h-14 items-center border-b px-4">
        <span className="text-sm font-bold">E2E 测试平台</span>
      </div>
      <nav className="flex flex-col gap-1 p-2">
        {navItems.map((item) => (
          <NavLink key={item.to} to={item.to} className={({ isActive }) => cn(
            'rounded-md px-3 py-2 text-sm font-medium transition-colors',
            isActive ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground',
          )}>{item.label}</NavLink>
        ))}
      </nav>
    </aside>
    <main className="flex-1 overflow-auto p-6">
      <Routes>
        <Route path="/" element={<CaseList />} />
        <Route path="/cases" element={<CaseList />} />
        <Route path="/cases/:id" element={<CaseEditor />} />
        <Route path="/suites" element={<SuiteList />} />
        <Route path="/runs" element={<RunList />} />
        <Route path="/runs/:id" element={<RunDetail />} />
        <Route path="/import" element={<Import />} />
        <Route path="/settings" element={<Settings />} />
      </Routes>
    </main>
  </div>
);
```

- [ ] **Step 2: Create all page components**

Each page follows the same pattern: `useQuery` for data, `useMutation` for writes, shadcn/ui for layout. The detailed code for all 7 pages (CaseList, CaseEditor, SuiteList, RunList, RunDetail, Import, Settings) follows the spec's design — see the spec document for the complete implementation of each page.

The CaseEditor is the most complex — it needs:
- Step list with drag-to-reorder (or up/down buttons)
- Per-step-type form rendering (navigate shows URL field, aiInput shows target+value, etc.)
- JSON view toggle
- loginRequired switch

- [ ] **Step 3: Verify frontend builds**

Run: `pnpm --filter @yq-workflow/e2e-platform exec vite build`
Expected: Build succeeds

- [ ] **Step 4: Commit**

```bash
git add apps/e2e-platform/web/src/
git commit -m "feat(e2e-platform): add all frontend pages with routing"
```

---

### Task 12: Dockerfile + docker-compose.yml

**Files:**
- Create: `apps/e2e-platform/Dockerfile`
- Create: `docker-compose.yml` (monorepo root)

- [ ] **Step 1: Create Dockerfile**

```dockerfile
FROM node:20-slim AS base
RUN apt-get update && apt-get install -y \
    chromium \
    fonts-noto-cjk \
    --no-install-recommends \
    && rm -rf /var/lib/apt/lists/*
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium
ENV PUPPETEER_SKIP_DOWNLOAD=true

FROM base AS deps
WORKDIR /app
RUN corepack enable pnpm
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/e2e-platform/package.json apps/e2e-platform/
RUN pnpm install --frozen-lockfile --filter @yq-workflow/e2e-platform...

FROM deps AS build
COPY . .
RUN pnpm --filter @yq-workflow/e2e-platform exec vite build
RUN pnpm --filter @yq-workflow/e2e-platform exec tsc -p tsconfig.server.json

FROM base AS prod
WORKDIR /app
COPY --from=build /app/apps/e2e-platform/dist ./dist
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/apps/e2e-platform/package.json ./package.json
VOLUME ["/app/data"]
EXPOSE 3001
CMD ["node", "dist/server/index.js"]
```

- [ ] **Step 2: Create docker-compose.yml at monorepo root**

```yaml
version: '3.8'

services:
  e2e-platform:
    build:
      context: .
      dockerfile: apps/e2e-platform/Dockerfile
    ports:
      - "3001:3001"
    volumes:
      - e2e-data:/app/data
    environment:
      - PORT=3001
      - E2E_DATA_DIR=/app/data
      - MIDSCENE_MODEL_API_KEY=${MIDSCENE_MODEL_API_KEY:-}
      - MIDSCENE_MODEL_NAME=${MIDSCENE_MODEL_NAME:-}
      - MIDSCENE_MODEL_BASE_URL=${MIDSCENE_MODEL_BASE_URL:-}
      - MIDSCENE_MODEL_FAMILY=${MIDSCENE_MODEL_FAMILY:-}

volumes:
  e2e-data:
```

- [ ] **Step 3: Verify Docker build succeeds**

```bash
docker build -t e2e-platform -f apps/e2e-platform/Dockerfile .
```
Expected: Build succeeds

- [ ] **Step 4: Commit**

```bash
git add apps/e2e-platform/Dockerfile docker-compose.yml
git commit -m "feat(e2e-platform): add Dockerfile and docker-compose.yml"
```

---

### Task 13: Final Verification

- [ ] **Step 1: Run full test suite**

```bash
pnpm --filter @yq-workflow/e2e-platform test
```
Expected: All tests pass

- [ ] **Step 2: Run typecheck**

```bash
pnpm --filter @yq-workflow/e2e-platform typecheck
```
Expected: No errors

- [ ] **Step 3: Run monorepo verify**

```bash
pnpm verify
```
Expected: Build + typecheck + test + lint + format all pass

- [ ] **Step 4: Manual smoke test**

```bash
cd apps/e2e-platform
pnpm dev:web  # in one terminal
pnpm dev      # in another terminal
```
Open `http://localhost:5173`, verify:
- Sidebar navigation works
- Can create a test case
- Can edit steps
- Can navigate to runs list
- Can open import page

- [ ] **Step 5: Final commit if any fixes were needed**

```bash
git add -A
git commit -m "fix(e2e-platform): final adjustments from verification"
```
