# Teambition OAuth Server + CLI 免登改造 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 引入 `apps/teambition-oauth-server/`（无状态 token 兑换服务，持 APP_SECRET），CLI 改用 userAccessToken 直连 Teambition API，用户经浏览器 SSO 一次性登录。

**Architecture:** OAuth Server 是纯 token 兑换器（2 个端点：exchange + refresh），不持久化、不代理 API。CLI 本地起临时 HTTP server 接 SSO 回调（TB 安全域名支持 127.0.0.1），拿到 code 后调 server 换 token，存本地 user-token.json。日常 API 调用直连 TB，accessToken 过期时经 server 刷新。

**Tech Stack:** TypeScript (ESM)、Fastify、esbuild、node:test、pnpm workspace。

## Global Constraints

- 全 TypeScript（`.ts`），ESM（`"type": "module"`）。
- 函数签名写 JSDoc；不写多余注释。
- 用中文回复用户（AGENTS.md 约定）。
- OAuth Server 无状态：不持久化、不缓存用户 token。
- `APP_SECRET` 只在 OAuth Server 环境变量，不入代码、不入 git。
- `APP_ID` 不是机密，可放 CLI 侧（SSO URL 明文传）。
- TB API 基址：`https://open.teambition.com/api`。
- SSO 端点：`GET /oauth/sso?app_id=X&redirect_uri=Y&state=Z` → 302。
- 换 token 端点：`POST /oauth/userAccessToken`，Header `Authorization: Bearer <appToken>`。
- 换 appToken 端点：`POST /appToken`，body `{appId, appSecret}`。
- refreshToken 永久有效（直至用户退出登录）。
- webhook 服务不改（仍用旧 APP_SECRET）。
- Node ≥18（yunqudev）/ ≥20（oauth-server，对齐 webhook）。

---

## Task 1: 脚手架 — teambition-oauth-server 包

创建新包 `apps/teambition-oauth-server/`，复用 webhook 的 Fastify + esbuild + Docker 模式。

**Files:**
- Create: `apps/teambition-oauth-server/package.json`
- Create: `apps/teambition-oauth-server/tsconfig.json`
- Create: `apps/teambition-oauth-server/.gitignore`
- Modify: `.gitignore`（加 oauth-server dist 忽略）

**Interfaces:**
- Produces: 空 Fastify 包骨架，供后续任务填充。

- [ ] **Step 1: 创建 package.json**

```json
{
  "name": "@yq-workflow/teambition-oauth-server",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "description": "Teambition OAuth token 兑换服务（无状态，持 APP_SECRET）",
  "main": "src/server.ts",
  "scripts": {
    "start": "tsx src/server.ts",
    "dev": "tsx watch src/server.ts",
    "build": "tsx scripts/build.ts",
    "typecheck": "tsc --noEmit",
    "test": "node --import tsx --test test/*.test.ts"
  },
  "dependencies": {
    "fastify": "^5.2.1"
  },
  "engines": {
    "node": ">=20"
  }
}
```

- [ ] **Step 2: 创建 tsconfig.json**

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "target": "ES2022",
    "esModuleInterop": true,
    "strict": true,
    "skipLibCheck": true,
    "noEmit": true
  },
  "include": ["src/**/*", "test/**/*", "scripts/**/*"]
}
```

- [ ] **Step 3: 创建 .gitignore**

```
node_modules
dist
*.tsbuildinfo
```

- [ ] **Step 4: 根 .gitignore 加 oauth-server dist 忽略**

在根 `.gitignore` 的 webhook dist 后面加：

```
# oauth-server bundle 产物(部署时打包,不入库)
apps/teambition-oauth-server/dist
```

- [ ] **Step 5: pnpm install + 验证**

```bash
pnpm install && pnpm --filter @yq-workflow/teambition-oauth-server typecheck
```

预期：typecheck PASS（空 src 目录无文件，不报错）。

- [ ] **Step 6: 提交**

```bash
git add -A && git commit -m "scaffold: teambition-oauth-server 包骨架"
```

---

## Task 2: oauth.ts 纯函数（TDD）

实现 OAuth 核心逻辑：换 appToken、换 userAccessToken、刷新 userAccessToken。这些都是纯 HTTP 调用函数，可 mock fetch 测试。

**Files:**
- Create: `apps/teambition-oauth-server/src/oauth.ts`
- Create: `apps/teambition-oauth-server/test/oauth.test.ts`

**Interfaces:**
- Produces:
  - `getAppToken(appId: string, appSecret: string, apiBase: string): Promise<{ appToken: string; expire: number }>`
  - `exchangeUserToken(appToken: string, code: string, apiBase: string): Promise<{ accessToken: string; refreshToken: string; userId: string; expiresIn: number }>`
  - `refreshUserToken(appToken: string, refreshToken: string, apiBase: string): Promise<{ accessToken: string; expiresIn: number }>`
  - `buildSsoUrl(appId: string, redirectUri: string, state: string, apiBase: string): string`

- [ ] **Step 1: 写测试**

创建 `apps/teambition-oauth-server/test/oauth.test.ts`：

```typescript
import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import { getAppToken, exchangeUserToken, refreshUserToken, buildSsoUrl } from '../src/oauth'

const API_BASE = 'https://open.teambition.com/api'

/** mock fetch，返回给定 JSON 响应。 */
function mockFetch(respBody: unknown, ok = true, statusText = 'OK') {
  const mocked = mock.fn(async () => ({
    ok,
    status: ok ? 200 : 400,
    statusText,
    json: async () => respBody,
    text: async () => JSON.stringify(respBody),
  }))
  globalThis.fetch = mocked as unknown as typeof globalThis.fetch
  return mocked
}

test('buildSsoUrl 拼接 SSO 授权 URL', () => {
  const url = buildSsoUrl('app-123', 'http://127.0.0.1:54321/callback', 'state-abc', API_BASE)
  assert.equal(
    url,
    'https://open.teambition.com/api/oauth/sso?app_id=app-123&redirect_uri=http%3A%2F%2F127.0.0.1%3A54321%2Fcallback&state=state-abc',
  )
})

test('getAppToken 正确发送 appId/appSecret 并解析响应', async () => {
  const mocked = mockFetch({ appToken: 'token-xyz', expire: 7200 })
  const result = await getAppToken('app-123', 'secret-456', API_BASE)
  assert.equal(result.appToken, 'token-xyz')
  assert.equal(result.expire, 7200)
  const call = mocked.mock.calls[0]
  assert.equal(call.arguments[0], 'https://open.teambition.com/api/appToken')
  const opts = call.arguments[1] as RequestInit
  assert.deepEqual(JSON.parse(opts.body as string), { appId: 'app-123', appSecret: 'secret-456' })
})

test('getAppToken 失败时抛错（含响应体）', async () => {
  mockFetch({ message: 'invalid secret' }, false, 'Bad Request')
  await assert.rejects(getAppToken('a', 'b', API_BASE), /invalid secret/)
})

test('exchangeUserToken 正确发送 code + appToken 头', async () => {
  const mocked = mockFetch({
    result: {
      accessToken: 'user-access-token',
      refreshToken: 'user-refresh-token',
      expires: 86400,
      tokenType: 'Bearer',
      userId: 'user-789',
    },
  })
  const result = await exchangeUserToken('app-token-1', 'code-abc', API_BASE)
  assert.equal(result.accessToken, 'user-access-token')
  assert.equal(result.refreshToken, 'user-refresh-token')
  assert.equal(result.userId, 'user-789')
  assert.equal(result.expiresIn, 86400)
  const call = mocked.mock.calls[0]
  assert.equal(call.arguments[0], 'https://open.teambition.com/api/oauth/userAccessToken')
  const opts = call.arguments[1] as RequestInit
  assert.equal((opts.headers as Record<string, string>).Authorization, 'Bearer app-token-1')
  assert.deepEqual(JSON.parse(opts.body as string), {
    code: 'code-abc',
    grantType: 'authorization_code',
  })
})

test('refreshUserToken 正确发送 refreshToken + grantType', async () => {
  const mocked = mockFetch({
    result: { accessToken: 'new-access', expires: 86400, tokenType: 'Bearer' },
  })
  const result = await refreshUserToken('app-token-1', 'refresh-xyz', API_BASE)
  assert.equal(result.accessToken, 'new-access')
  assert.equal(result.expiresIn, 86400)
  const call = mocked.mock.calls[0]
  const opts = call.arguments[1] as RequestInit
  assert.deepEqual(JSON.parse(opts.body as string), {
    refreshToken: 'refresh-xyz',
    grantType: 'refresh_token',
  })
})
```

- [ ] **Step 2: 跑测试确认失败**

```bash
pnpm --filter @yq-workflow/teambition-oauth-server test
```

预期：FAIL（`Cannot find module '../src/oauth'`）。

- [ ] **Step 3: 写实现**

创建 `apps/teambition-oauth-server/src/oauth.ts`：

```typescript
const DEFAULT_EXPIRES = 86400

/** buildSsoUrl 的参数。 */
interface SsoUrlParams {
  appId: string
  redirectUri: string
  state: string
  apiBase: string
}

/**
 * 拼接 Teambition SSO 授权 URL（GET /oauth/sso）。
 * @returns 完整的 SSO URL，浏览器打开后用户登录，TB 302 重定向到 redirect_uri?code=X&state=Y
 */
export function buildSsoUrl(appId: string, redirectUri: string, state: string, apiBase: string): string {
  const params = new URLSearchParams({
    app_id: appId,
    redirect_uri: redirectUri,
    state,
  })
  return `${apiBase}/oauth/sso?${params.toString()}`
}

/** getAppToken 的返回。 */
interface AppTokenResult {
  appToken: string
  expire: number
}

/**
 * 用 appId + appSecret 换取应用级 appToken（POST /appToken）。
 * @returns { appToken, expire }
 */
export async function getAppToken(
  appId: string,
  appSecret: string,
  apiBase: string,
): Promise<AppTokenResult> {
  const res = await fetch(`${apiBase}/appToken`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ appId, appSecret }),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`换取 appToken 失败：${res.status} ${res.statusText} - ${text}`)
  }
  const data = (await res.json()) as { appToken?: string; expire?: number }
  if (!data.appToken) throw new Error('换取 appToken 失败：响应缺少 appToken')
  return { appToken: data.appToken, expire: data.expire ?? 0 }
}

/** exchangeUserToken 的返回。 */
interface UserTokenResult {
  accessToken: string
  refreshToken: string
  userId: string
  expiresIn: number
}

/**
 * 用 appToken + authorization code 换取用户 userAccessToken（POST /oauth/userAccessToken, grantType=authorization_code）。
 * @returns { accessToken, refreshToken, userId, expiresIn }
 */
export async function exchangeUserToken(
  appToken: string,
  code: string,
  apiBase: string,
): Promise<UserTokenResult> {
  const res = await fetch(`${apiBase}/oauth/userAccessToken`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${appToken}`,
    },
    body: JSON.stringify({ code, grantType: 'authorization_code' }),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`换取 userAccessToken 失败：${res.status} ${res.statusText} - ${text}`)
  }
  const data = (await res.json()) as {
    result?: { accessToken?: string; refreshToken?: string; userId?: string; expires?: number }
  }
  const r = data.result
  if (!r?.accessToken) throw new Error('换取 userAccessToken 失败：响应缺少 accessToken')
  return {
    accessToken: r.accessToken,
    refreshToken: r.refreshToken ?? '',
    userId: r.userId ?? '',
    expiresIn: r.expires ?? DEFAULT_EXPIRES,
  }
}

/** refreshUserToken 的返回。 */
interface RefreshResult {
  accessToken: string
  expiresIn: number
}

/**
 * 用 appToken + refreshToken 刷新 userAccessToken（POST /oauth/userAccessToken, grantType=refresh_token）。
 * @returns { accessToken, expiresIn }
 */
export async function refreshUserToken(
  appToken: string,
  refreshToken: string,
  apiBase: string,
): Promise<RefreshResult> {
  const res = await fetch(`${apiBase}/oauth/userAccessToken`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${appToken}`,
    },
    body: JSON.stringify({ refreshToken, grantType: 'refresh_token' }),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`刷新 userAccessToken 失败：${res.status} ${res.statusText} - ${text}`)
  }
  const data = (await res.json()) as {
    result?: { accessToken?: string; expires?: number }
  }
  const r = data.result
  if (!r?.accessToken) throw new Error('刷新 userAccessToken 失败：响应缺少 accessToken')
  return {
    accessToken: r.accessToken,
    expiresIn: r.expires ?? DEFAULT_EXPIRES,
  }
}
```

- [ ] **Step 4: 跑测试确认通过**

```bash
pnpm --filter @yq-workflow/teambition-oauth-server test
```

预期：PASS（5 tests）。

- [ ] **Step 5: 提交**

```bash
git add apps/teambition-oauth-server/src/oauth.ts apps/teambition-oauth-server/test/oauth.test.ts
git commit -m "feat: oauth.ts 纯函数(getAppToken/exchangeUserToken/refreshUserToken/buildSsoUrl)"
```

---

## Task 3: config.ts + server.ts + routes + server 测试

实现 Fastify 服务：config（读环境变量）、server（注册路由）、exchange/refresh/healthz 端点。路由注入 oauth 模块依赖，便于测试 mock。

**Files:**
- Create: `apps/teambition-oauth-server/src/config.ts`
- Create: `apps/teambition-oauth-server/src/server.ts`
- Create: `apps/teambition-oauth-server/test/server.test.ts`

**Interfaces:**
- Consumes: `getAppToken`, `exchangeUserToken`, `refreshUserToken` from oauth.ts (Task 2)
- Produces:
  - `loadConfig(): ServerConfig` — 读环境变量 `TB_APP_ID`/`TB_APP_SECRET`/`TB_API_BASE`/`PORT`
  - `buildServer(config, deps?): FastifyInstance` — 注册路由，deps 可注入 mock oauth 函数

- [ ] **Step 1: 写 config.ts**

创建 `apps/teambition-oauth-server/src/config.ts`：

```typescript
export interface ServerConfig {
  appId: string
  appSecret: string
  apiBase: string
  port: number
}

/**
 * 从环境变量读取服务配置。
 * 必填：TB_APP_ID、TB_APP_SECRET；可选：TB_API_BASE（默认 open.teambition.com）、PORT（默认 3001）。
 */
export function loadConfig(): ServerConfig {
  const appId = process.env.TB_APP_ID
  const appSecret = process.env.TB_APP_SECRET
  if (!appId || !appSecret) {
    throw new Error('缺少必填环境变量：TB_APP_ID 和 TB_APP_SECRET')
  }
  return {
    appId,
    appSecret,
    apiBase: process.env.TB_API_BASE || 'https://open.teambition.com/api',
    port: Number(process.env.PORT) || 3001,
  }
}
```

- [ ] **Step 2: 写 server.ts**

创建 `apps/teambition-oauth-server/src/server.ts`：

```typescript
import Fastify, { type FastifyInstance } from 'fastify'
import { realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { type ServerConfig, loadConfig } from './config'
import { getAppToken, exchangeUserToken, refreshUserToken } from './oauth'

/** oauth 依赖接口（便于测试注入 mock）。 */
export interface OauthDeps {
  getAppToken: typeof getAppToken
  exchangeUserToken: typeof exchangeUserToken
  refreshUserToken: typeof refreshUserToken
}

const defaultDeps: OauthDeps = { getAppToken, exchangeUserToken, refreshUserToken }

/**
 * 构建 Fastify 实例（便于测试注入依赖）。
 * @param config 服务配置（appId/appSecret/apiBase/port）
 * @param deps oauth 依赖注入（测试用 mock）
 */
export const buildServer = (config: ServerConfig, deps: OauthDeps = defaultDeps): FastifyInstance => {
  const app = Fastify({ logger: false })

  app.get('/healthz', async () => ({ status: 'ok' }))

  app.post('/auth/exchange', async (req, reply) => {
    const { code } = req.body as { code?: string }
    if (!code) return reply.code(400).send({ error: '缺少 code' })
    try {
      const appToken = await deps.getAppToken(config.appId, config.appSecret, config.apiBase)
      const result = await deps.exchangeUserToken(appToken.appToken, code, config.apiBase)
      return result
    } catch (err) {
      return reply.code(502).send({ error: (err as Error).message })
    }
  })

  app.post('/auth/refresh', async (req, reply) => {
    const { refreshToken } = req.body as { refreshToken?: string }
    if (!refreshToken) return reply.code(400).send({ error: '缺少 refreshToken' })
    try {
      const appToken = await deps.getAppToken(config.appId, config.appSecret, config.apiBase)
      const result = await deps.refreshUserToken(appToken.appToken, refreshToken, config.apiBase)
      return result
    } catch (err) {
      return reply.code(502).send({ error: (err as Error).message })
    }
  })

  return app
}

const start = async (): Promise<void> => {
  const config = loadConfig()
  const app = buildServer(config)
  try {
    await app.listen({ port: config.port, host: '0.0.0.0' })
    console.log(`teambition-oauth-server listening on :${config.port}`)
  } catch (e) {
    console.error(e)
    process.exit(1)
  }
}

const isMain = (): boolean => {
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
  } catch {
    return false
  }
}
if (isMain()) start()
```

- [ ] **Step 3: 写 server 测试**

创建 `apps/teambition-oauth-server/test/server.test.ts`：

```typescript
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildServer, type OauthDeps } from '../src/server'

const config = {
  appId: 'test-app',
  appSecret: 'test-secret',
  apiBase: 'https://open.teambition.com/api',
  port: 0,
}

/** 构建 mock oauth deps，记录调用参数，返回固定结果。 */
function mockDeps(overrides?: Partial<OauthDeps>): OauthDeps {
  return {
    getAppToken: async () => ({ appToken: 'mock-app-token', expire: 7200 }),
    exchangeUserToken: async () => ({
      accessToken: 'mock-access',
      refreshToken: 'mock-refresh',
      userId: 'mock-user',
      expiresIn: 86400,
    }),
    refreshUserToken: async () => ({ accessToken: 'mock-new-access', expiresIn: 86400 }),
    ...overrides,
  }
}

test('GET /healthz 返回 ok', async () => {
  const app = buildServer(config, mockDeps())
  const res = await app.inject({ method: 'GET', url: '/healthz' })
  assert.equal(res.statusCode, 200)
  assert.deepEqual(res.json(), { status: 'ok' })
})

test('POST /auth/exchange 成功返回 token', async () => {
  const app = buildServer(config, mockDeps())
  const res = await app.inject({
    method: 'POST',
    url: '/auth/exchange',
    payload: { code: 'test-code' },
  })
  assert.equal(res.statusCode, 200)
  const body = res.json()
  assert.equal(body.accessToken, 'mock-access')
  assert.equal(body.refreshToken, 'mock-refresh')
  assert.equal(body.userId, 'mock-user')
})

test('POST /auth/exchange 缺 code 返回 400', async () => {
  const app = buildServer(config, mockDeps())
  const res = await app.inject({ method: 'POST', url: '/auth/exchange', payload: {} })
  assert.equal(res.statusCode, 400)
})

test('POST /auth/exchange oauth 失败返回 502', async () => {
  const app = buildServer(config, mockDeps({
    exchangeUserToken: async () => { throw new Error('invalid code') },
  }))
  const res = await app.inject({
    method: 'POST',
    url: '/auth/exchange',
    payload: { code: 'bad' },
  })
  assert.equal(res.statusCode, 502)
  assert.match(res.json().error, /invalid code/)
})

test('POST /auth/refresh 成功返回新 accessToken', async () => {
  const app = buildServer(config, mockDeps())
  const res = await app.inject({
    method: 'POST',
    url: '/auth/refresh',
    payload: { refreshToken: 'test-refresh' },
  })
  assert.equal(res.statusCode, 200)
  assert.equal(res.json().accessToken, 'mock-new-access')
})

test('POST /auth/refresh 缺 refreshToken 返回 400', async () => {
  const app = buildServer(config, mockDeps())
  const res = await app.inject({ method: 'POST', url: '/auth/refresh', payload: {} })
  assert.equal(res.statusCode, 400)
})
```

- [ ] **Step 4: 跑测试**

```bash
pnpm --filter @yq-workflow/teambition-oauth-server test
```

预期：PASS（oauth 5 + server 6 = 11 tests）。

- [ ] **Step 5: typecheck**

```bash
pnpm --filter @yq-workflow/teambition-oauth-server typecheck
```

预期：PASS。

- [ ] **Step 6: 提交**

```bash
git add apps/teambition-oauth-server/src apps/teambition-oauth-server/test
git commit -m "feat: server.ts + config.ts(exchange/refresh/healthz 路由 + 依赖注入)"
```

---

## Task 4: Docker + build 脚本 + README

参考 webhook 的 build/Docker 模式，让 oauth-server 可 Docker 部署。

**Files:**
- Create: `apps/teambition-oauth-server/scripts/build.ts`
- Create: `apps/teambition-oauth-server/Dockerfile`
- Create: `apps/teambition-oauth-server/docker-compose.yml`
- Create: `apps/teambition-oauth-server/README.md`

- [ ] **Step 1: 创建 build.ts**

创建 `apps/teambition-oauth-server/scripts/build.ts`（参考 webhook build.ts）：

```typescript
#!/usr/bin/env node
import { build, type BuildOptions } from 'esbuild'
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = join(__dirname, '..')
const DIST = join(ROOT, 'dist')

const options: BuildOptions = {
  entryPoints: [join(ROOT, 'src', 'server.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  outfile: join(DIST, 'server.bundle.js'),
  banner: {
    js: "import { createRequire } from 'node:module';\nconst require = createRequire(import.meta.url);",
  },
  logLevel: 'info',
}

await build(options)

mkdirSync(DIST, { recursive: true })
writeFileSync(join(DIST, 'package.json'), JSON.stringify({ type: 'module' }, null, 2) + '\n')
```

- [ ] **Step 2: 创建 Dockerfile**

```dockerfile
FROM node:24-alpine

WORKDIR /app

COPY dist/server.bundle.js dist/package.json ./dist/

EXPOSE 3001

CMD ["node", "dist/server.bundle.js"]
```

- [ ] **Step 3: 创建 docker-compose.yml**

```yaml
services:
  teambition-oauth-server:
    build: .
    container_name: teambition-oauth-server
    restart: unless-stopped
    ports:
      - '3001:3001'
    environment:
      - TB_APP_ID=${TB_APP_ID}
      - TB_APP_SECRET=${TB_APP_SECRET}
      - TB_API_BASE=https://open.teambition.com/api
      - PORT=3001
```

- [ ] **Step 4: 创建 README.md**

```markdown
# teambition-oauth-server

Teambition OAuth token 兑换服务（无状态）。持有 APP_SECRET，提供 code→token 兑换和 token 刷新两个端点。CLI 本地完成 SSO 登录后调此服务换 token。

## 端点

| 方法 | 路径 | 入参 | 出参 |
|------|------|------|------|
| POST | /auth/exchange | `{code}` | `{accessToken, refreshToken, userId, expiresIn}` |
| POST | /auth/refresh | `{refreshToken}` | `{accessToken, expiresIn}` |
| GET | /healthz | - | `{status:"ok"}` |

## 部署

```sh
# 构建
pnpm --filter @yq-workflow/teambition-oauth-server build

# Docker
export TB_APP_ID=xxx
export TB_APP_SECRET=xxx
docker compose up -d
```

环境变量：`TB_APP_ID`（必填）、`TB_APP_SECRET`（必填）、`TB_API_BASE`（默认 `https://open.teambition.com/api`）、`PORT`（默认 3001）。

## 开发

- `pnpm test` — 跑 `test/*.test.ts`。
- `pnpm typecheck` — tsc 类型检查。
- `pnpm build` — esbuild 打包到 `dist/`。
```

- [ ] **Step 5: 构建验证**

```bash
pnpm --filter @yq-workflow/teambition-oauth-server build
```

预期：`dist/server.bundle.js` + `dist/package.json` 生成。

- [ ] **Step 6: 提交**

```bash
git add apps/teambition-oauth-server
git commit -m "feat: oauth-server Docker 部署 + build 脚本 + README"
```

---

## Task 5: teambition config.ts 改造 — 读 user-token.json

在 `packages/teambition/src/config.ts` 新增 user-token.json 读取，保留旧 secrets 读取（webhook 仍用）。

**Files:**
- Modify: `packages/teambition/src/config.ts`
- Create: `packages/teambition/src/userToken.ts`
- Modify: `packages/teambition/src/index.ts`（导出新函数）

**Interfaces:**
- Produces:
  - `UserTokenFile` 接口：`{ brokerUrl, accessToken, refreshToken, userId, expireAt }`
  - `getUserToken(): UserTokenFile | null` — 读 `~/.yq-workflow/user-token.json`
  - `saveUserToken(token: UserTokenFile): void` — 写 `~/.yq-workflow/user-token.json`
  - `BROKER_URL_DEFAULT` — 默认 broker 地址（从环境变量 `TB_BROKER_URL` 或写死）

- [ ] **Step 1: 创建 userToken.ts**

创建 `packages/teambition/src/userToken.ts`：

```typescript
import { existsSync, readFileSync, writeFileSync, chmodSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** 用户 token 文件结构（~/.yq-workflow/user-token.json）。 */
export interface UserTokenFile {
  /** OAuth Server 地址 */
  brokerUrl: string
  /** Teambition userAccessToken */
  accessToken: string
  /** Teambition refreshToken（永久有效） */
  refreshToken: string
  /** 登录用户 ID */
  userId: string
  /** accessToken 过期时间（ms timestamp） */
  expireAt: number
}

const TOKEN_FILE = (): string => join(homedir(), '.yq-workflow', 'user-token.json')

/**
 * 读取用户 token 文件；不存在返回 null。
 */
export function getUserToken(): UserTokenFile | null {
  const f = TOKEN_FILE()
  if (!existsSync(f)) return null
  try {
    return JSON.parse(readFileSync(f, 'utf8')) as UserTokenFile
  } catch {
    return null
  }
}

/**
 * 写入用户 token 文件（权限 600）。
 */
export function saveUserToken(token: UserTokenFile): void {
  const f = TOKEN_FILE()
  writeFileSync(f, JSON.stringify(token, null, 2) + '\n', 'utf8')
  try {
    chmodSync(f, 0o600)
  } catch {
    // chmod 失败不阻断（Windows 不支持）
  }
}
```

- [ ] **Step 2: 导出新函数**

在 `packages/teambition/src/index.ts` 末尾加：

```typescript
export { getUserToken, saveUserToken, type UserTokenFile } from './userToken'
```

- [ ] **Step 3: typecheck + test**

```bash
pnpm --filter @yq-workflow/teambition typecheck && pnpm --filter @yq-workflow/teambition test 2>/dev/null; echo "teambition 无测试目录则跳过"
```

预期：typecheck PASS。

- [ ] **Step 4: 提交**

```bash
git add packages/teambition/src/userToken.ts packages/teambition/src/index.ts
git commit -m "feat: teambition 包新增 userToken.ts(读写 user-token.json)"
```

---

## Task 6: teambition token.ts + request.ts 改造 — userAccessToken + broker refresh

改造 token.ts（优先用 userAccessToken，过期调 broker refresh）和 request.ts（Bearer 用 userAccessToken，operatorId 用 userId）。

**Files:**
- Modify: `packages/teambition/src/token.ts`
- Modify: `packages/teambition/src/request.ts`

**Interfaces:**
- Consumes: `getUserToken`, `saveUserToken` from userToken.ts (Task 5)
- Produces:
  - `getToken(): Promise<string>` — 返回有效 userAccessToken；过期自动经 broker 刷新

- [ ] **Step 1: 重写 token.ts**

把 `packages/teambition/src/token.ts` 完整替换为：

```typescript
import { getUserToken, saveUserToken } from './userToken'

const REFRESH_LEAD_MS = 60 * 1000

/**
 * 获取当前有效的 userAccessToken。
 * 命中本地缓存（未过期）直接返回；过期时调 broker /auth/refresh 刷新并更新本地文件。
 * @returns userAccessToken
 * @throws 若未登录（无 user-token.json）或刷新失败
 */
export const getToken = async (): Promise<string> => {
  const token = getUserToken()
  if (!token) {
    throw new Error(
      '未登录 Teambition。请在 opencode 中调 yunqudev_login 工具，或运行 devFlow login。',
    )
  }

  const now = Date.now()
  if (now < token.expireAt - REFRESH_LEAD_MS) {
    return token.accessToken
  }

  // 过期：调 broker 刷新
  const res = await fetch(`${token.brokerUrl}/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken: token.refreshToken }),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`刷新 userAccessToken 失败：${res.status} ${res.statusText} - ${text}`)
  }
  const data = (await res.json()) as { accessToken?: string; expiresIn?: number }
  if (!data.accessToken) throw new Error('刷新 userAccessToken 失败：响应缺少 accessToken')

  // 更新本地文件
  saveUserToken({
    ...token,
    accessToken: data.accessToken,
    expireAt: Date.now() + (data.expiresIn ?? 86400) * 1000,
  })

  return data.accessToken
}
```

- [ ] **Step 2: 改 request.ts**

把 `packages/teambition/src/request.ts` 的 `request` 函数改为用 userAccessToken + userId：

```typescript
import { API_BASE } from './config'
import { getToken } from './token'
import { getUserToken } from './userToken'

export interface RequestOptions {
  method?: string
  body?: unknown
  headers?: Record<string, string>
  operatorId?: string
}

/**
 * 统一请求封装：自动注入 userAccessToken 鉴权头并处理错误。
 * operatorId 默认取 user-token.json 的 userId（可用 options.operatorId 覆盖）。
 */
export const request = async <T = unknown>(
  path: string,
  options: RequestOptions = {},
): Promise<T> => {
  const token = await getToken()
  const userToken = getUserToken()
  const { body, headers, operatorId } = options
  const method = options.method || 'GET'

  const reqHeaders: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...headers,
  }
  const opId = operatorId || userToken?.userId
  if (opId) {
    reqHeaders['x-operator-id'] = opId
  }

  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: reqHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })

  if (!res.ok) {
    const text = await res.text()
    throw new Error(
      `Teambition 请求失败 ${method} ${path}：${res.status} ${res.statusText} - ${text}`,
    )
  }

  return res.json() as Promise<T>
}
```

> 注意：去掉了 `X-Tenant-Id`/`X-Tenant-Type`（userAccessToken 自带租户上下文）。webhook 仍用旧 request（它经 getAppToken 路径），但 webhook 直接 import `@yq-workflow/teambition`，改造后 webhook 也会走新 request——webhook 需要单独适配（本次不改 webhook，webhook 的 `config.ts` 仍注入 APP_SECRET 到 teambition 包的旧 `getTeambitionCredentials`，但 request.ts 已改用 userAccessToken）。
>
> **webhook 兼容方案**：webhook 作为特例，仍需一个走 appToken 的 request 路径。在 request.ts 保留一个 `requestWithAppToken` 导出（webhook 专用，走旧 appToken 逻辑），`request` 改为 userAccessToken。或者 webhook 维持自己的请求封装。**最小改动**：request.ts 导出两个函数——`request`（userAccessToken，CLI 用）和 `requestWithAppToken`（appToken，webhook 用）。

- [ ] **Step 3: 保留旧 appToken request 给 webhook（requestWithAppToken）**

在 `request.ts` 末尾加：

```typescript
// ── webhook 兼容：旧 appToken 路径（webhook 仍用 APP_SECRET） ──
import { getTeambitionCredentials } from './config'
import { getAppToken } from './getAppToken'

let cachedAppToken: string | null = null
let appTokenExpireAt = 0

export const requestWithAppToken = async <T = unknown>(
  path: string,
  options: RequestOptions = {},
): Promise<T> => {
  const now = Date.now()
  if (!cachedAppToken || now >= appTokenExpireAt - REFRESH_LEAD_MS) {
    const { appToken, expire } = await getAppToken()
    cachedAppToken = appToken
    appTokenExpireAt = Date.now() + expire * 1000
  }
  const { ORG_ID, OPERATOR_ID } = getTeambitionCredentials()
  const { body, headers, operatorId } = options
  const method = options.method || 'GET'
  const reqHeaders: Record<string, string> = {
    Authorization: `Bearer ${cachedAppToken}`,
    'X-Tenant-Id': ORG_ID,
    'X-Tenant-Type': 'organization',
    ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...headers,
  }
  if (operatorId || OPERATOR_ID) {
    reqHeaders['x-operator-id'] = operatorId || OPERATOR_ID
  }
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: reqHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`Teambition 请求失败 ${method} ${path}：${res.status} ${res.statusText} - ${text}`)
  }
  return res.json() as Promise<T>
}
```

> `REFRESH_LEAD_MS` 已在文件顶部定义（从 token.ts 复制常量）。注意 `getAppToken` 已存在于 `packages/teambition/src/getAppToken.ts`，直接 import。

- [ ] **Step 4: webhook 改用 requestWithAppToken**

webhook 的 `handleMerge.ts` 等服务文件 import `request` 改为 `requestWithAppToken`。搜索 webhook src 中所有 `request` 的 import/调用：

```bash
grep -rn "from '@yq-workflow/teambition'" apps/webhook/src/ | head
```

webhook 通过 `@yq-workflow/teambition` 的 index.ts 间接用 request。需要在 index.ts 导出 `requestWithAppToken`，webhook 改用它。

在 `packages/teambition/src/index.ts` 加：

```typescript
export { requestWithAppToken } from './request'
```

然后 webhook 的 handleMerge 等改用 `requestWithAppToken`（如果 webhook 直接调 `request`）。检查 webhook 代码实际怎么调——如果 webhook 通过 teambition 包的高层 API（如 `getTaskDetail`）间接调 request，那高层 API 需要也导出 appToken 版本，或 webhook 维持旧 teambition 包版本。

**最安全方案**：webhook 不改（它的 teambition 调用链不改），只是确保 `getTaskDetail` 等高层函数仍走旧 appToken 路径。但这需要高层函数也用 `requestWithAppToken`。

检查 `packages/teambition/src/getTaskDetail.ts` 等高层函数怎么调 request：

```bash
grep -n "import.*request" packages/teambition/src/*.ts | grep -v test
```

如果所有高层函数都 `import { request } from './request'`，改 request 为 userAccessToken 会影响 webhook。**因此**：高层函数改为接受可选的 request 函数参数，默认用 userAccessToken 版，webhook 传入 requestWithAppToken。

**更简方案**：高层函数不改，request.ts 用运行时检测——如果读得到 user-token.json 就走 userAccessToken，否则走旧 appToken。这样 webhook（无 user-token.json）自动走 appToken，CLI（有 user-token.json）走 userAccessToken。无需改高层函数或 webhook。

- [ ] **Step 5: request.ts 运行时自动检测（替代 Step 2/3 的双函数方案）**

把 request.ts 改为自动检测：有 user-token.json 走 userAccessToken，否则走 appToken。删除 requestWithAppToken（不需要了）。

把 `packages/teambition/src/request.ts` 完整替换为：

```typescript
import { API_BASE, getTeambitionCredentials } from './config'
import { getAppToken } from './getAppToken'
import { getUserToken } from './userToken'
import { getToken } from './token'

export interface RequestOptions {
  method?: string
  body?: unknown
  headers?: Record<string, string>
  operatorId?: string
}

const REFRESH_LEAD_MS = 60 * 1000

// appToken 缓存（旧路径，webhook 用）
let cachedAppToken: string | null = null
let appTokenExpireAt = 0

/**
 * 统一请求封装：运行时自动检测鉴权方式。
 * 有 user-token.json → 用 userAccessToken（CLI 路径，过期自动经 broker 刷新）。
 * 否则 → 用 appToken（webhook 路径，用 APP_SECRET 换取）。
 */
export const request = async <T = unknown>(
  path: string,
  options: RequestOptions = {},
): Promise<T> => {
  const { body, headers, operatorId } = options
  const method = options.method || 'GET'
  const reqHeaders: Record<string, string> = {
    ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...headers,
  }

  const userToken = getUserToken()
  if (userToken) {
    // CLI 路径：userAccessToken
    const accessToken = await getToken()
    reqHeaders.Authorization = `Bearer ${accessToken}`
    const opId = operatorId || userToken.userId
    if (opId) reqHeaders['x-operator-id'] = opId
  } else {
    // webhook 路径：appToken（旧）
    const now = Date.now()
    if (!cachedAppToken || now >= appTokenExpireAt - REFRESH_LEAD_MS) {
      const { appToken, expire } = await getAppToken()
      cachedAppToken = appToken
      appTokenExpireAt = Date.now() + expire * 1000
    }
    const { ORG_ID, OPERATOR_ID } = getTeambitionCredentials()
    reqHeaders.Authorization = `Bearer ${cachedAppToken}`
    reqHeaders['X-Tenant-Id'] = ORG_ID
    reqHeaders['X-Tenant-Type'] = 'organization'
    const opId = operatorId || OPERATOR_ID
    if (opId) reqHeaders['x-operator-id'] = opId
  }

  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: reqHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })

  if (!res.ok) {
    const text = await res.text()
    throw new Error(
      `Teambition 请求失败 ${method} ${path}：${res.status} ${res.statusText} - ${text}`,
    )
  }

  return res.json() as Promise<T>
}
```

- [ ] **Step 6: typecheck**

```bash
pnpm typecheck
```

预期：PASS（含 teambition、webhook、yunqudev、oauth-server）。

- [ ] **Step 7: 提交**

```bash
git add packages/teambition/src/token.ts packages/teambition/src/request.ts
git commit -m "feat: teambition request 运行时自动检测(userAccessToken vs appToken) + token.ts broker refresh"
```

---

## Task 7: yunqudev login 命令 + plugin tool + checkConfig + SKILL.md

实现 CLI 登录流程（devFlow login）、plugin.ts 的 yunqudev_login tool、checkConfig 门禁改造、SKILL.md 补充登录章节。

**Files:**
- Create: `apps/yunqudev/src/scripts/login.ts`
- Modify: `apps/yunqudev/src/scripts/devFlow.ts`（加 login 分支）
- Modify: `apps/yunqudev/opencode/plugin.ts`（加 yunqudev_login tool）
- Modify: `apps/yunqudev/src/scripts/checkConfig.ts`（检测 user-token.json）
- Modify: `apps/yunqudev/skills/yunqudev/SKILL.md`（加登录章节）
- Modify: `apps/yunqudev/dist-opencode-install.md`（凭证引导改为引导登录）

**Interfaces:**
- Consumes: `buildSsoUrl` from oauth.ts (Task 2, 但 login.ts 在 yunqudev 包里, 不直接 import oauth-server 的 oauth.ts——yunqudev 自己内联 buildSsoUrl 逻辑或从 teambition 包导出)
- Produces:
  - `devFlow login` — 启动登录流程，写 user-token.json

> **APP_ID 来源**：login.ts 需要 APP_ID 拼 SSO URL。APP_ID 不是机密，放在 CLI 配置里。来源：从 `~/.yq-workflow/secrets.json` 的 teambition.APP_ID 读（旧文件仍有），或写死在代码里，或从 user-token.json 的 brokerUrl 同源推断。最简单：保留 secrets.json 的 teambition.APP_ID（只是 APP_ID，不是 SECRET）。

- [ ] **Step 1: 创建 login.ts**

创建 `apps/yunqudev/src/scripts/login.ts`：

```typescript
#!/usr/bin/env node
/**
 * login — Teambition SSO 登录，换取 userAccessToken 并写入本地。
 *
 * 流程：起本地临时 HTTP server → 拼 SSO URL → 打开浏览器 → 收 code → 调 broker 换 token → 写本地。
 *
 * 环境变量/配置：
 *   TB_BROKER_URL — OAuth Server 地址（如 http://10.0.0.5:3001），必填
 *   TB_APP_ID — Teambition 应用 ID（SSO URL 用，非机密），必填
 *
 * 退出码：0 成功；1 错误。
 */
import { createServer, type Server } from 'node:http'
import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { existsSync, readFileSync } from 'node:fs'
import { saveUserToken } from '@yq-workflow/teambition'

const API_BASE = 'https://open.teambition.com/api'

/** 读 APP_ID（从 secrets.json teambition 段，非机密）。 */
function getAppId(): string {
  const secretsFile = join(homedir(), '.yq-workflow', 'secrets.json')
  if (existsSync(secretsFile)) {
    try {
      const raw = JSON.parse(readFileSync(secretsFile, 'utf8')) as { teambition?: { APP_ID?: string } }
      if (raw.teambition?.APP_ID) return raw.teambition.APP_ID
    } catch {}
  }
  const envAppId = process.env.TB_APP_ID
  if (envAppId) return envAppId
  throw new Error('缺少 APP_ID：请在 ~/.yq-workflow/secrets.json 的 teambition.APP_ID 填写，或设 TB_APP_ID 环境变量')
}

/** 读 broker URL（从环境变量）。 */
function getBrokerUrl(): string {
  const url = process.env.TB_BROKER_URL
  if (!url) throw new Error('缺少 TB_BROKER_URL 环境变量（OAuth Server 地址，如 http://10.0.0.5:3001）')
  return url
}

/** 起本地临时 HTTP server 等待 SSO 回调，返回 {code, server}（收到 code 后需手动关 server）。 */
function waitForCallback(): Promise<{ code: string; server: Server }> {
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      if (url.pathname === '/callback') {
        const code = url.searchParams.get('code')
        if (code) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
          res.end('<html><body><h1>登录成功，可关闭此页面</h1></body></html>')
          resolve({ code, server })
        } else {
          res.writeHead(400)
          res.end('missing code')
        }
      } else {
        res.writeHead(404)
        res.end('not found')
      }
    })
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      if (addr && typeof addr === 'object') {
        // server 已就绪，外部拿 port 拼 URL
      }
    })
  })
}

/** 获取本地 server 端口（server.listen 后调用）。 */
function getPort(server: Server): number {
  const addr = server.address()
  return addr && typeof addr === 'object' ? addr.port : 0
}

/** 平台无关打开浏览器。 */
function openBrowser(url: string): void {
  const cmd =
    process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start' : 'xdg-open'
  try {
    spawn(cmd, [url], { detached: true, stdio: 'ignore' }).unref()
  } catch {
    console.error(`无法自动打开浏览器，请手动访问：\n${url}`)
  }
}

/** 主流程。 */
async function main(): Promise<void> {
  const appId = getAppId()
  const brokerUrl = getBrokerUrl()

  // 1. 起本地 server
  const { promise, server } = (() => {
    let resolveCb!: (v: { code: string; server: Server }) => void
    let rejectCb!: (e: Error) => void
    const promise = new Promise<{ code: string; server: Server }>((res, rej) => {
      resolveCb = res
      rejectCb = rej
    })
    const server = createServer((req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      if (url.pathname === '/callback') {
        const code = url.searchParams.get('code')
        if (code) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
          res.end('<html><body><h1>登录成功，可关闭此页面</h1></body></html>')
          resolveCb({ code, server })
        } else {
          res.writeHead(400)
          res.end('missing code')
        }
      } else {
        res.writeHead(404)
        res.end('not found')
      }
    })
    server.on('error', rejectCb)
    server.listen(0, '127.0.0.1')
    return { promise, server }
  })()

  const port = getPort(server)
  const redirectUri = `http://127.0.0.1:${port}/callback`
  const state = Math.random().toString(36).slice(2)
  const ssoUrl = `${API_BASE}/oauth/sso?app_id=${encodeURIComponent(appId)}&redirect_uri=${encodeURIComponent(redirectUri)}&state=${state}`

  console.error(`SSO URL: ${ssoUrl}`)
  openBrowser(ssoUrl)
  console.error('浏览器已打开，请在浏览器中完成 Teambition 登录...')

  // 2. 等回调
  const { code } = await promise
  server.close()

  // 3. 调 broker 换 token
  console.error('收到授权码，正在换取 token...')
  const res = await fetch(`${brokerUrl}/auth/exchange`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`换取 token 失败：${res.status} ${res.statusText} - ${text}`)
  }
  const tokenData = (await res.json()) as {
    accessToken: string
    refreshToken: string
    userId: string
    expiresIn: number
  }

  // 4. 写本地
  saveUserToken({
    brokerUrl,
    accessToken: tokenData.accessToken,
    refreshToken: tokenData.refreshToken,
    userId: tokenData.userId,
    expireAt: Date.now() + tokenData.expiresIn * 1000,
  })

  console.error(`登录成功！userId=${tokenData.userId}`)
}

main().catch((err) => {
  console.error(`错误：${(err as Error).message}`)
  process.exit(1)
})
```

- [ ] **Step 2: devFlow.ts 加 login 分支**

在 `apps/yunqudev/src/scripts/devFlow.ts` 的 main() switch 里加：

```typescript
    case 'login': {
      const fs = await import('node:fs')
      const { spawn } = await import('node:child_process')
      const loginScript = join(__dirname, 'login.js')
      if (!fs.existsSync(loginScript)) {
        process.stderr.write(`[devFlow login] login.js 不存在：${loginScript}\n`)
        code = EXIT_ERR
      } else {
        const r = spawnSync('node', [loginScript], { stdio: 'inherit', env: process.env })
        code = r.status ?? EXIT_ERR
      }
      break
    }
```

并在 main() 开头用法提示里加一行 `login`（无参数）。

- [ ] **Step 3: plugin.ts 加 yunqudev_login tool**

在 `apps/yunqudev/opencode/plugin.ts` 的 tool 对象里加：

```typescript
      yunqudev_login: tool({
        description: '登录 Teambition（SSO）。检测到未登录（缺 user-token.json）时调用。会自动打开浏览器，用户完成登录后返回 userId。需 TB_BROKER_URL 环境变量。',
        args: {},
        async execute() {
          return fmt(await run('devFlow.js', ['login']))
        },
      }),
```

- [ ] **Step 4: checkConfig.ts 门禁改为检测 user-token.json**

在 `apps/yunqudev/src/scripts/checkConfig.ts` 的 `evaluateConfig` 函数里，改为检测 `~/.yq-workflow/user-token.json` 是否存在且 accessToken 未过期（过期不算缺失——会自动刷新）。同时检测 `TB_BROKER_URL` 环境变量。

把 `evaluateConfig` 改为：

```typescript
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

function evaluateConfig(): { ready: boolean; missing: RequiredField[] } {
  const missing: RequiredField[] = []
  const tokenFile = join(homedir(), '.yq-workflow', 'user-token.json')
  if (!existsSync(tokenFile)) {
    missing.push({
      section: 'teambition',
      key: 'user-token',
      desc: '未登录 Teambition（~/.yq-workflow/user-token.json 不存在）。请在 opencode 中调 yunqudev_login 工具登录。',
    })
  }
  if (!process.env.TB_BROKER_URL) {
    missing.push({
      section: 'env',
      key: 'TB_BROKER_URL',
      desc: 'OAuth Server 地址（如 http://10.0.0.5:3001），用于 Teambition token 兑换/刷新',
    })
  }
  // gitlab 段仍从 secrets.json 读
  const secrets = {
    teambition: getTeambitionCredentials() as unknown as Record<string, string>,
    gitlab: getGitlabConfig() as unknown as Record<string, string>,
  }
  const gitlabMissing = findMissing(secrets).filter((f) => f.section === 'gitlab')
  missing.push(...gitlabMissing)
  return { ready: missing.length === 0, missing }
}
```

> 注意：`RequiredField` 的 section 类型需扩展含 `'env'`。调整 `RequiredField` 接口。

- [ ] **Step 5: SKILL.md 加登录章节**

在 `apps/yunqudev/skills/yunqudev/SKILL.md` 的「错误处理」段后加：

```markdown
## 登录（首次使用）

首次使用或缺 `~/.yq-workflow/user-token.json` 时，调 `yunqudev_login` 工具登录：
- 工具自动打开浏览器到 Teambition SSO 页面
- 用户在浏览器登录 + 同意
- 工具自动拿到 token 写入本地
- 登录一次后永久有效（refreshToken 自动刷新 accessToken）

前提：环境变量 `TB_BROKER_URL` 已设（OAuth Server 地址）。
```

- [ ] **Step 6: typecheck + build + test**

```bash
pnpm typecheck && pnpm --filter @yq-workflow/yunqudev test && pnpm --filter @yq-workflow/yunqudev build
```

预期：全过。

- [ ] **Step 7: 提交**

```bash
git add apps/yunqudev/src/scripts/login.ts apps/yunqudev/src/scripts/devFlow.ts apps/yunqudev/src/scripts/checkConfig.ts apps/yunqudev/opencode/plugin.ts apps/yunqudev/skills/yunqudev/SKILL.md apps/yunqudev/dist
git commit -m "feat: devFlow login + yunqudev_login tool + checkConfig 改检测 user-token"
```

---

## Task 8: 全量验证

- [ ] **Step 1: 全包 typecheck + test + lint + format**

```bash
pnpm typecheck && pnpm test && pnpm lint && pnpm format:check
```

- [ ] **Step 2: oauth-server build**

```bash
pnpm --filter @yq-workflow/teambition-oauth-server build
```

预期：`dist/server.bundle.js` 生成。

- [ ] **Step 3: yunqudev build（确保 dist 同步）**

```bash
pnpm --filter @yq-workflow/yunqudev build
```

- [ ] **Step 4: 提交（若有 format/lint 修复）**

```bash
git add -A && git commit -m "chore: 全量验证通过" || echo "无变更"
```

---

## Self-Review 笔记

**Spec 覆盖：**
- §2 OAuth 流程 → Task 2（oauth.ts 三个函数）✓
- §3.1 三方职责 → Task 7（login.ts 本地 server + broker exchange）✓
- §3.2 OAuth Server → Task 1-4 ✓
- §3.3 CLI 改造 → Task 5-7 ✓
- §3.4 凭证文件变化 → Task 5（userToken.ts）✓
- §3.5 登录交互流 → Task 7（yunqudev_login tool）✓
- §4 安全（APP_SECRET 只在 env）→ Task 4（docker-compose env）✓
- §5 测试 → Task 2（oauth.test）+ Task 3（server.test）✓
- §6 部署 → Task 4（Docker）✓
- §7 webhook 不变 → Task 6（request.ts 运行时检测，webhook 自动走 appToken）✓

**类型一致性：** `UserTokenFile` 在 Task 5 定义（brokerUrl/accessToken/refreshToken/userId/expireAt），Task 6 token.ts 消费，Task 7 login.ts 产出——字段名一致。`buildSsoUrl` 参数 Task 2 定义、Task 7 login.ts 内联（不直接 import oauth-server 的 oauth.ts，避免 yunqudev 依赖 oauth-server）。

**占位符扫描：** 无 TBD/TODO。Task 6 Step 2-4 的多轮设计探索已在 Step 5 收敛为运行时检测方案，最终代码在 Step 5 给出完整版。
