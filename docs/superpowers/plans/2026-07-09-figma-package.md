# Figma OpenAPI 客户端包实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 新建 `packages/figma`（`@yq-workflow/figma`），提供 Figma REST API 的薄封装客户端——注入 access token、query 序列化、类型错误，复用 `@figma/rest-api-spec` 官方类型。

**Architecture:** 与 `@yq-workflow/teambition`/`@yq-workflow/gitlab` 同构的 private ESM 包，无构建步骤（被 apps 的 esbuild 直接引用 src 源）。核心是一个 `request<T>(path, opts)` 函数，内部读凭证并注入 `X-Figma-Token` header；凭证来自 `~/.yq-workflow/user-token.json` 的 `figma.token` 段或 `FIGMA_TOKEN` 环境变量。

**Tech Stack:** TypeScript（strict, ESNext, ESM）、Node ≥20 原生 `fetch`、Node 原生 test runner（`node --import tsx --test`）、`@figma/rest-api-spec`（仅类型）。

## Global Constraints

- 包名 `@yq-workflow/figma`，private，`"type": "module"`，`exports: { ".": "./src/index.ts" }`（与现有包一致，无构建）。
- ESM only，无 `.js`/`.mjs` 源码；函数签名需 JSDoc。
- `engines.node` ≥20（根 `package.json` 约束）；运行时依赖全局 `fetch`（Node ≥18 原生）。
- 测试运行器：Node 原生 `node:test` + `node:assert/strict`，**禁止引入 vitest**。
- Figma REST API 认证 header 是 `X-Figma-Token`，**不是** `Authorization: Bearer`。
- 凭证读取优先级：环境变量 `FIGMA_TOKEN` > `~/.yq-workflow/user-token.json` 的 `figma.token` 段；**不读 `secrets.json`**。
- 包间无共享代码——读 user-token.json 的逻辑内联在本包 `config.ts`（与 teambition/gitlab 各自内联一致）。
- `@figma/rest-api-spec` 是 `dependencies`（运行时虽只用类型，但消费者应随它安装，且 `exports` 字段无 `types` 单独条目，沿用现有包直接导出 src 源的约定）。

---

## File Structure

| 文件 | 职责 |
|------|------|
| `packages/figma/package.json` | 包元数据、`@figma/rest-api-spec` 依赖、test script |
| `packages/figma/tsconfig.json` | 继承 `tsconfig.base.json`，rootDir: src |
| `packages/figma/src/config.ts` | 读凭证（env > user-token.json），缓存 + reset |
| `packages/figma/src/request.ts` | `request<T>` + `FigmaApiError` + `RequestOptions` + `API_BASE` |
| `packages/figma/src/types.ts` | re-export `@figma/rest-api-spec` 常用类型 |
| `packages/figma/src/index.ts` | 桶导出 |
| `packages/figma/src/config.test.ts` | 凭证读取测试 |
| `packages/figma/src/request.test.ts` | request 封装测试 |

---

### Task 1: 包脚手架（package.json + tsconfig.json）

**Files:**
- Create: `packages/figma/package.json`
- Create: `packages/figma/tsconfig.json`

**Interfaces:**
- Produces: 一个可被 pnpm workspace 识别的新包 `@yq-workflow/figma`；后续任务在此包内加源码。

- [ ] **Step 1: 创建 `packages/figma/package.json`**

```json
{
  "name": "@yq-workflow/figma",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "description": "Figma REST API 客户端(独立包;esbuild 直接编译 src 源)",
  "exports": {
    ".": "./src/index.ts"
  },
  "scripts": {
    "test": "node --import tsx --test src/*.test.ts"
  },
  "dependencies": {
    "@figma/rest-api-spec": "^0.41.0"
  }
}
```

- [ ] **Step 2: 创建 `packages/figma/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "rootDir": "src"
  },
  "include": ["src/**/*.ts"]
}
```

- [ ] **Step 3: 安装依赖**

Run: `pnpm install`
Expected: `@figma/rest-api-spec` 被 pnpm 安装到 `packages/figma`，`pnpm-lock.yaml` 更新；workspace 注册了新包。

验证：`pnpm --filter @yq-workflow/figma exec node -e "console.log(require('@figma/rest-api-spec/package.json').version)"`（若 ESM 报错，用 `pnpm ls @figma/rest-api-spec --filter @yq-workflow/figma` 确认已链接，应输出 `0.41.0`）。

- [ ] **Step 4: 提交**

```bash
git add packages/figma/package.json packages/figma/tsconfig.json pnpm-lock.yaml
git commit -m "feat(figma): 新增 @yq-workflow/figma 包脚手架"
```

---

### Task 2: 凭证读取（config.ts）— TDD

**Files:**
- Create: `packages/figma/src/config.ts`
- Create: `packages/figma/src/config.test.ts`

**Interfaces:**
- Consumes: `~/.yq-workflow/user-token.json`（读 `figma.token` 字段）、`process.env.FIGMA_TOKEN`
- Produces:
  - `getFigmaToken(): string` — 返回 token，缺失抛 `Error`
  - `resetSecretsCache(): void` — 重置内部文件缓存
  - `type FigmaTokenFile { token: string }` — user-token.json 中 figma 段的类型
  - 内部通过 `process.env.YQ_FIGMA_TOKEN_FILE` 支持测试注入自定义 user-token.json 路径（非公开 API，但实现里读取它）

- [ ] **Step 1: 写失败测试 `packages/figma/src/config.test.ts`**

```ts
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { getFigmaToken, resetSecretsCache } from './config'

const ORIG_ENV = process.env.FIGMA_TOKEN
const ORIG_FILE = process.env.YQ_FIGMA_TOKEN_FILE

/** 在 dir 下写 user-token.json（figma 段由 obj 提供）。 */
function writeUserToken(dir: string, obj: unknown): string {
  mkdirSync(dir, { recursive: true })
  const f = join(dir, 'user-token.json')
  writeFileSync(f, JSON.stringify(obj), 'utf8')
  return f
}

before(() => {
  delete process.env.FIGMA_TOKEN
})

after(() => {
  if (ORIG_ENV === undefined) delete process.env.FIGMA_TOKEN
  else process.env.FIGMA_TOKEN = ORIG_ENV
  if (ORIG_FILE === undefined) delete process.env.YQ_FIGMA_TOKEN_FILE
  else process.env.YQ_FIGMA_TOKEN_FILE = ORIG_FILE
  resetSecretsCache()
})

test('env FIGMA_TOKEN 优先于 user-token.json', () => {
  delete process.env.FIGMA_TOKEN
  const tmp = mkdtempSync(join(tmpdir(), 'figma-cfg-'))
  const f = writeUserToken(tmp, { figma: { token: 'file-token' } })
  process.env.YQ_FIGMA_TOKEN_FILE = f
  process.env.FIGMA_TOKEN = 'env-token'
  resetSecretsCache()
  assert.equal(getFigmaToken(), 'env-token')
  rmSync(tmp, { recursive: true, force: true })
})

test('无 env 时从 user-token.json figma 段读 token', () => {
  delete process.env.FIGMA_TOKEN
  const tmp = mkdtempSync(join(tmpdir(), 'figma-cfg-'))
  const f = writeUserToken(tmp, { figma: { token: 'file-token-xyz' } })
  process.env.YQ_FIGMA_TOKEN_FILE = f
  resetSecretsCache()
  assert.equal(getFigmaToken(), 'file-token-xyz')
  rmSync(tmp, { recursive: true, force: true })
})

test('两者都缺失时抛错，错误信息含引导', () => {
  delete process.env.FIGMA_TOKEN
  process.env.YQ_FIGMA_TOKEN_FILE = '/nonexistent/path/no-file.json'
  resetSecretsCache()
  assert.throws(
    () => getFigmaToken(),
    /Figma.*token|FIGMA_TOKEN|user-token\.json/i,
  )
})

test('resetSecretsCache 后文件读取重生效', () => {
  delete process.env.FIGMA_TOKEN
  // 第一次：文件不存在 → 抛错
  process.env.YQ_FIGMA_TOKEN_FILE = '/nonexistent/a.json'
  resetSecretsCache()
  assert.throws(() => getFigmaToken())
  // 写入文件，但不 reset → 仍命中 null 缓存，应抛错
  const tmp = mkdtempSync(join(tmpdir(), 'figma-cfg-'))
  const f = writeUserToken(tmp, { figma: { token: 'after-reset' } })
  process.env.YQ_FIGMA_TOKEN_FILE = f
  assert.throws(() => getFigmaToken())
  // reset 后 → 读到新值
  resetSecretsCache()
  assert.equal(getFigmaToken(), 'after-reset')
  rmSync(tmp, { recursive: true, force: true })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `pnpm --filter @yq-workflow/figma test`
Expected: FAIL，报 `Cannot find module './config'`

- [ ] **Step 3: 写最小实现 `packages/figma/src/config.ts`**

```ts
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** user-token.json 中 figma 段的结构。 */
export interface FigmaTokenFile {
  token: string
}

/** 返回 user-token.json 文件路径（测试可通过 YQ_FIGMA_TOKEN_FILE 注入）。 */
function tokenFile(): string {
  return process.env.YQ_FIGMA_TOKEN_FILE ?? join(homedir(), '.yq-workflow', 'user-token.json')
}

let cachedFile: Record<string, unknown> | null | undefined

/** 读 user-token.json 整份；不存在/解析失败返回 null。 */
function readUserToken(): Record<string, unknown> | null {
  if (cachedFile === undefined) {
    const f = tokenFile()
    if (!existsSync(f)) {
      cachedFile = null
    } else {
      try {
        const raw = JSON.parse(readFileSync(f, 'utf8'))
        cachedFile = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null
      } catch {
        cachedFile = null
      }
    }
  }
  return cachedFile
}

/**
 * 取 Figma access token。优先级：env FIGMA_TOKEN > user-token.json 的 figma.token。
 * 缺失时抛错。注意：env 每次实时读（无缓存），文件内容缓存（resetSecretsCache 清）。
 */
export function getFigmaToken(): string {
  const env = process.env.FIGMA_TOKEN
  if (env) return env

  const raw = readUserToken()
  const figma = (raw?.figma ?? {}) as Record<string, unknown>
  const token = figma.token ? String(figma.token) : ''
  if (!token) {
    throw new Error(
      '缺少 Figma access token。请在 Figma → Settings → Personal access tokens 生成 token，' +
        '写入 ~/.yq-workflow/user-token.json 的 figma.token 字段，或设置 FIGMA_TOKEN 环境变量。',
    )
  }
  return token
}

/** 重置文件缓存（测试间隔离用）。 */
export function resetSecretsCache(): void {
  cachedFile = undefined
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `pnpm --filter @yq-workflow/figma test`
Expected: PASS（4 个测试全过）

- [ ] **Step 5: 提交**

```bash
git add packages/figma/src/config.ts packages/figma/src/config.test.ts
git commit -m "feat(figma): 凭证读取（env FIGMA_TOKEN > user-token.json figma 段）"
```

---

### Task 3: request 封装（request.ts）— TDD

**Files:**
- Create: `packages/figma/src/request.ts`
- Create: `packages/figma/src/request.test.ts`

**Interfaces:**
- Consumes: `getFigmaToken` from Task 2
- Produces:
  - `API_BASE = 'https://api.figma.com/v1'`
  - `interface RequestOptions { method?: string; body?: unknown; headers?: Record<string,string>; query?: Record<string, string|number|boolean|undefined> }`
  - `class FigmaApiError extends Error { status, statusText, path, responseBody }`
  - `request<T>(path: string, opts?: RequestOptions): Promise<T>`

- [ ] **Step 1: 写失败测试 `packages/figma/src/request.test.ts`**

```ts
import { test, before, after, beforeEach, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'

import { request, FigmaApiError, API_BASE, type RequestOptions } from './request'
import { resetSecretsCache } from './config'

const ORIG_ENV = process.env.FIGMA_TOKEN

before(() => {
  process.env.FIGMA_TOKEN = 'test-token'
})

after(() => {
  if (ORIG_ENV === undefined) delete process.env.FIGMA_TOKEN
  else process.env.FIGMA_TOKEN = ORIG_ENV
})

let fetchMock: ReturnType<typeof mock.fn>
let originalFetch: typeof globalThis.fetch

beforeEach(() => {
  resetSecretsCache()
  originalFetch = globalThis.fetch
  fetchMock = mock.fn()
  globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch
})

afterEach(() => {
  globalThis.fetch = originalFetch
})

test('注入 X-Figma-Token header，URL 拼接 API_BASE + path', async () => {
  fetchMock.mock.mockImplementation(async () => ({
    ok: true,
    json: async () => ({ result: 'ok' }),
  }))
  await request('/files/abc')
  assert.equal(fetchMock.mock.calls.length, 1)
  const [url, init] = fetchMock.mock.calls[0].arguments
  assert.equal(url, `${API_BASE}/files/abc`)
  assert.equal((init as RequestInit).headers['X-Figma-Token'], 'test-token')
})

test('query 对象序列化：普通键值 + undefined 跳过 + number/boolean 转字符串', async () => {
  fetchMock.mock.mockImplementation(async () => ({ ok: true, json: async () => ({}) }))
  await request('/files/abc', {
    query: { depth: 2, ids: '1:2', geometry: undefined, flat: true },
  })
  const url = fetchMock.mock.calls[0].arguments[0] as string
  assert.ok(url.startsWith(`${API_BASE}/files/abc?`), url)
  // 顺序不稳定，逐项断言存在性
  assert.ok(url.includes('depth=2'), url)
  assert.ok(url.includes('ids=1%3A2'), url) // 冒号会被 encodeURI
  assert.ok(url.includes('flat=true'), url)
  assert.ok(!url.includes('geometry'), url) // undefined 被跳过
})

test('body 存在时设 Content-Type: application/json 并序列化', async () => {
  fetchMock.mock.mockImplementation(async () => ({ ok: true, json: async () => ({}) }))
  await request('/comments/abc', { method: 'POST', body: { message: 'hi' } })
  const init = fetchMock.mock.calls[0].arguments[1] as RequestInit
  assert.equal(init.method, 'POST')
  assert.equal(init.headers['Content-Type'], 'application/json')
  assert.equal(init.body, JSON.stringify({ message: 'hi' }))
})

test('成功时返回 res.json()', async () => {
  fetchMock.mock.mockImplementation(async () => ({
    ok: true,
    json: async () => ({ data: 42 }),
  }))
  const r = await request<{ data: number }>('/me')
  assert.deepEqual(r, { data: 42 })
})

test('!res.ok 时抛 FigmaApiError，含 status/statusText/path/responseBody', async () => {
  fetchMock.mock.mockImplementation(async () => ({
    ok: false,
    status: 403,
    statusText: 'Forbidden',
    text: async () => '{"err":"no access"}',
  }))
  await assert.rejects(
    () => request('/files/xyz'),
    (err: unknown) => {
      assert.ok(err instanceof FigmaApiError)
      const e = err as FigmaApiError
      assert.equal(e.status, 403)
      assert.equal(e.statusText, 'Forbidden')
      assert.equal(e.path, '/files/xyz')
      assert.equal(e.responseBody, '{"err":"no access"}')
      assert.match(e.message, /403/)
      return true
    },
  )
})

test('自定义 headers 与注入的 header 合并（调用方优先）', async () => {
  fetchMock.mock.mockImplementation(async () => ({ ok: true, json: async () => ({}) }))
  await request('/files/abc', { headers: { 'X-Custom': '1' } })
  const headers = (fetchMock.mock.calls[0].arguments[1] as RequestInit).headers
  assert.equal(headers['X-Custom'], '1')
  assert.equal(headers['X-Figma-Token'], 'test-token')
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `pnpm --filter @yq-workflow/figma test`
Expected: FAIL，报 `Cannot find module './request'`

- [ ] **Step 3: 写最小实现 `packages/figma/src/request.ts`**

```ts
import { getFigmaToken } from './config'

/** Figma REST API 基础地址。 */
export const API_BASE = 'https://api.figma.com/v1'

export interface RequestOptions {
  method?: string
  body?: unknown
  headers?: Record<string, string>
  /** query 参数；undefined 值会被跳过。 */
  query?: Record<string, string | number | boolean | undefined>
}

/** Figma API 错误（非 2xx 响应抛出），含状态/路径/响应体便于上层区分。 */
export class FigmaApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly statusText: string,
    public readonly path: string,
    public readonly responseBody: string,
  ) {
    super(`Figma 请求失败 ${status} ${statusText} - ${path}`)
    this.name = 'FigmaApiError'
  }
}

/** 序列化 query 对象为 ?a=b&c=d 字符串（undefined 跳过）。 */
function buildQuery(query: RequestOptions['query']): string {
  if (!query) return ''
  const pairs: string[] = []
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined) continue
    pairs.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
  }
  return pairs.length ? `?${pairs.join('&')}` : ''
}

/**
 * 发起 Figma REST API 请求，注入 X-Figma-Token。
 * @param path 形如 /files/:key 的路径（不含 base）
 * @param opts method/body/headers/query
 * @returns 解析后的 JSON 响应
 */
export const request = async <T = unknown>(
  path: string,
  opts: RequestOptions = {},
): Promise<T> => {
  const { method, body, headers, query } = opts
  const token = getFigmaToken()
  const reqHeaders: Record<string, string> = {
    'X-Figma-Token': token,
    ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...headers,
  }

  const res = await fetch(`${API_BASE}${path}${buildQuery(query)}`, {
    method: method || 'GET',
    headers: reqHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })

  if (!res.ok) {
    const text = await res.text()
    throw new FigmaApiError(res.status, res.statusText, path, text)
  }

  return res.json() as Promise<T>
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `pnpm --filter @yq-workflow/figma test`
Expected: PASS（所有测试通过）

- [ ] **Step 5: 提交**

```bash
git add packages/figma/src/request.ts packages/figma/src/request.test.ts
git commit -m "feat(figma): request<T> 薄封装（X-Figma-Token + query 序列化 + FigmaApiError）"
```

---

### Task 4: 类型 re-export（types.ts）+ 桶导出（index.ts）

**Files:**
- Create: `packages/figma/src/types.ts`
- Create: `packages/figma/src/index.ts`

**Interfaces:**
- Consumes: `@figma/rest-api-spec`、Task 2/3 产物
- Produces: 包的公共入口——`request`, `FigmaApiError`, `API_BASE`, `RequestOptions`, `getFigmaToken`, `resetSecretsCache`, 以及 re-export 的官方类型。

- [ ] **Step 1: 创建 `packages/figma/src/types.ts`**

```ts
/**
 * 从 @figma/rest-api-spec re-export 常用类型，调用方只依赖 @yq-workflow/figma 即可。
 * 冷门类型可由调用方直接 `import { type X } from '@figma/rest-api-spec'`。
 */
export type {
  GetFileResponse,
  GetFileNodesResponse,
  GetImagesResponse,
  GetImageFillsResponse,
  GetCommentsResponse,
  PostCommentRequestBody,
  PostCommentResponse,
  DeleteCommentResponse,
  GetMeResponse,
  GetLocalVariablesResponse,
  GetPublishedVariablesResponse,
  PostVariablesRequestBody,
} from '@figma/rest-api-spec'
```

> 注：上述类型名已对照 `@figma/rest-api-spec@0.41.0` 实际导出核对（注意官方用单数 `PostComment`/`DeleteComment`，变量是 `GetLocalVariablesResponse`/`GetPublishedVariablesResponse`）。若后续升级该包后类型名变更，Task 4 Step 3 的 grep 命令可重新核对。

- [ ] **Step 2: 创建 `packages/figma/src/index.ts`**

```ts
/** @yq-workflow/figma — Figma REST API 客户端(独立包)。 */
export { request, FigmaApiError, API_BASE, type RequestOptions } from './request'
export { getFigmaToken, resetSecretsCache, type FigmaTokenFile } from './config'
export type * from './types'
```

- [ ] **Step 3: 运行类型检查**

Run: `pnpm typecheck`
Expected: PASS（全包 tsc --noEmit 无错误）。类型名已在写计划阶段对照 `@figma/rest-api-spec@0.41.0` 实际导出核对过。若报 `Type 'X' is not exported`（包升级后名称漂移），用以下命令查实际名称并修正 `types.ts`：
```bash
grep -oE "^export type [A-Za-z]+" node_modules/@figma/rest-api-spec/dist/api_types.ts | sort -u
```

- [ ] **Step 4: 提交**

```bash
git add packages/figma/src/types.ts packages/figma/src/index.ts
git commit -m "feat(figma): 类型 re-export 与桶导出"
```

---

### Task 5: 集成验证（typecheck + test + lint + format）

**Files:**
- 无新增/修改（仅运行验证命令）

- [ ] **Step 1: 全包类型检查**

Run: `pnpm typecheck`
Expected: PASS，包含新 `packages/figma` 无错误。

- [ ] **Step 2: 全包测试**

Run: `pnpm test`
Expected: PASS，`@yq-workflow/figma` 的测试被 `pnpm -r test` 自动纳入并全部通过。

- [ ] **Step 3: lint**

Run: `pnpm lint`
Expected: PASS（无错误）。若有风格问题，跑 `pnpm lint:fix` 自动修。

- [ ] **Step 4: format 检查**

Run: `pnpm format:check`
Expected: PASS。若失败，跑 `pnpm format` 修复后 `git add` 变更。

- [ ] **Step 5: 冒烟测试——从 index.ts 导入**

确认桶导出可用：
```bash
pnpm --filter @yq-workflow/figma exec node --input-type=module -e "
import { request, FigmaApiError, API_BASE, getFigmaToken, type RequestOptions } from '@yq-workflow/figma'
console.log(typeof request, typeof FigmaApiError, API_BASE, typeof getFigmaToken)
"
```
Expected: 输出 `function function https://api.figma.com/v1 function`，无 import 错误。

- [ ] **Step 6: 若 format/lint 产生改动则提交**

```bash
git add -A
git diff --cached --quiet || git commit -m "style(figma): lint/format 修正"
```

---

## Self-Review

**Spec coverage（对照 spec 各节）：**
- 包结构 § → Task 1（脚手架）+ 各 Task 的文件清单 ✓
- 认证与凭证读取 §（env > user-token.json、不读 secrets.json、不刷新、缺失抛错引导）→ Task 2 ✓
- request 封装 §（X-Figma-Token、query 序列化、FigmaApiError、扩展点）→ Task 3 ✓
- 类型 re-export § → Task 4 ✓
- 测试 §（Node 原生 test runner、config/request 两个测试文件）→ Task 2/3 ✓
- 类型检查与 lint § → Task 5 ✓
- 非目标 §（YAGNI）→ 无对应任务，符合预期 ✓

**Placeholder scan：** 无 TBD/TODO；所有代码步骤含完整代码；类型名不存在的风险已在 Task 4 Step 3 给出明确查证命令和修正流程。

**Type consistency：** `getFigmaToken`/`resetSecretsCache`/`FigmaApiError`/`request`/`API_BASE`/`RequestOptions` 在 Task 2→3→4→5 引用名一致；测试通过 `process.env.YQ_FIGMA_TOKEN_FILE` 注入自定义路径（`tokenFile()` 内部读取），`FIGMA_TOKEN_FILE` 不再作为导出符号。`FigmaTokenFile` 在 index.ts 导出（Task 4）与 config.ts 定义（Task 2）一致。

**风险点（已缓解）：**
1. ~~`@figma/rest-api-spec` 类型名随版本变~~ → 写计划阶段已对照 v0.41.0 实际导出核对，Task 4 Step 3 保留 grep 命令供包升级后复查。
2. Node 原生 `mock.fn` 的 mock 实现细节 → 测试用 `mockImplementation` 返回类 Response 对象，`request.ts` 仅用 `res.ok/status/statusText/text/json`，最小依赖面。
