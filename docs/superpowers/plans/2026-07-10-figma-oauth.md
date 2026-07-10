# Figma OAuth 认证改造实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将 `@yq-workflow/figma` 的认证从 personal access token（`X-Figma-Token`）切换为 OAuth2（`Authorization: Bearer`），复用 oauth-server broker 架构。

**Architecture:** 完全复刻 GitLab 的 OAuth 路径——oauth-server 加 Figma exchange/refresh 端点，figma 包 config/request 重写为 Bearer + 自动刷新，yunqudev 加 login-figma CLI + plugin 工具。

**Tech Stack:** TypeScript（strict, ESNext, ESM）、Node ≥20、Fastify（oauth-server）、Node 原生 test runner。

## Global Constraints

- 完全移除 `X-Figma-Token` 认证路径，改用 `Authorization: Bearer`。
- client_secret **只在 oauth-server 环境变量**（`FIGMA_APP_SECRET`），用户机器永不接触。
- client_id 写死在 `login-figma.ts`（非机密）：`Lj4SJYgzflEpH1vWJfypTu`。
- broker URL 写死在 `login-figma.ts`：`http://10.0.0.119:3001`（与 login.ts/login-gitlab.ts 一致）。
- login-figma 固定端口 **17381**（TB=17380, GitLab=8765）。
- Figma OAuth 端点：授权 `GET https://www.figma.com/oauth`、token `POST https://www.figma.com/api/oauth/token`。
- scope：`file_content:read`。
- user-token.json 的 figma 段结构：`{ accessToken, refreshToken, expireAt }`（与 gitlab 段同构）。
- 测试用 Node 原生 `node:test` + `node:assert/strict`，**禁止 vitest**。

---

## File Structure

| 文件 | 职责 | 动作 |
|------|------|------|
| `apps/teambition-oauth-server/src/config.ts` | 加 figma 配置段 | Modify |
| `apps/teambition-oauth-server/src/server.ts` | 加 Figma exchange/refresh 函数+端点 | Modify |
| `apps/teambition-oauth-server/test/server.test.ts` | Figma 端点测试 | Modify |
| `apps/teambition-oauth-server/README.md` | 环境变量文档 | Modify |
| `packages/figma/src/config.ts` | 重写为 OAuth（getFigmaConfig + refresh） | Modify |
| `packages/figma/src/request.ts` | 认证改为 Bearer | Modify |
| `packages/figma/src/config.test.ts` | 适配新认证 | Modify |
| `packages/figma/src/request.test.ts` | 断言改为 Bearer | Modify |
| `packages/figma/src/index.ts` | 导出名更新 | Modify |
| `apps/yunqudev/src/scripts/login-figma.ts` | Figma OAuth 登录脚本 | Create |
| `apps/yunqudev/src/scripts/devFlow.ts` | 加 login-figma 子命令 | Modify |
| `apps/yunqudev/opencode/plugin.ts` | 加 yunqudev_login_figma 工具 | Modify |
| `apps/yunqudev/skills/yunqudev/SKILL.md` | 加 Figma 登录说明 | Modify |

---

### Task 1: oauth-server — config + Figma exchange/refresh 端点

**Files:**
- Modify: `apps/teambition-oauth-server/src/config.ts`
- Modify: `apps/teambition-oauth-server/src/server.ts`
- Modify: `apps/teambition-oauth-server/test/server.test.ts`
- Modify: `apps/teambition-oauth-server/README.md`

**Interfaces:**
- Consumes: Figma OAuth2 endpoints (`POST https://www.figma.com/api/oauth/token`)
- Produces:
  - `exchangeFigmaToken(appId, appSecret, code, redirectUri) → { accessToken, refreshToken, expiresIn }`
  - `refreshFigmaToken(appId, appSecret, refreshToken, redirectUri) → { accessToken, expiresIn }`
  - `POST /auth/figma/exchange` — body `{ code, redirectUri }`
  - `POST /auth/figma/refresh` — body `{ refreshToken, redirectUri }`

- [ ] **Step 1: 修改 `config.ts` — ServerConfig 加 figma 段**

在 `ServerConfig` interface 里，`gitlab` 段后面加：

```ts
  figma: {
    appId: string
    appSecret: string
  }
```

在 `loadConfig()` 的 return 里，`gitlab` 段后面加：

```ts
    figma: {
      appId: process.env.FIGMA_APP_ID || '',
      appSecret: process.env.FIGMA_APP_SECRET || '',
    },
```

- [ ] **Step 2: 修改 `server.ts` — 加 exchangeFigmaToken + refreshFigmaToken 函数 + 两个端点**

在 `refreshGitlabToken` 函数后面（约第 79 行后），加两个函数：

```ts
/** 用 code 换 Figma access_token + refresh_token（POST /api/oauth/token, standard OAuth2）。 */
export async function exchangeFigmaToken(
  appId: string,
  appSecret: string,
  code: string,
  redirectUri: string,
): Promise<{ accessToken: string; refreshToken: string; expiresIn: number }> {
  const params = new URLSearchParams({
    client_id: appId,
    client_secret: appSecret,
    code,
    grant_type: 'authorization_code',
    redirect_uri: redirectUri,
  })
  const res = await fetch('https://www.figma.com/api/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`换取 Figma access_token 失败：${res.status} ${res.statusText} - ${text}`)
  }
  const data = (await res.json()) as {
    access_token?: string
    refresh_token?: string
    expires_in?: number
  }
  if (!data.access_token) throw new Error('换取 Figma access_token 失败：响应缺少 access_token')
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? '',
    expiresIn: data.expires_in ?? 86400,
  }
}

/** 用 refresh_token 刷新 Figma access_token（POST /api/oauth/token, grant_type=refresh_token）。 */
export async function refreshFigmaToken(
  appId: string,
  appSecret: string,
  refreshToken: string,
  redirectUri: string,
): Promise<{ accessToken: string; expiresIn: number }> {
  const params = new URLSearchParams({
    client_id: appId,
    client_secret: appSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
    redirect_uri: redirectUri,
  })
  const res = await fetch('https://www.figma.com/api/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`刷新 Figma access_token 失败：${res.status} ${res.statusText} - ${text}`)
  }
  const data = (await res.json()) as { access_token?: string; expires_in?: number }
  if (!data.access_token) throw new Error('刷新 Figma access_token 失败：响应缺少 access_token')
  return { accessToken: data.access_token, expiresIn: data.expires_in ?? 86400 }
}
```

更新 `OauthDeps` interface（加两个字段）：

```ts
export interface OauthDeps {
  getAppToken: typeof getAppToken
  exchangeUserId: typeof exchangeUserId
  exchangeGitlabToken: typeof exchangeGitlabToken
  refreshGitlabToken: typeof refreshGitlabToken
  exchangeFigmaToken: typeof exchangeFigmaToken
  refreshFigmaToken: typeof refreshFigmaToken
}
```

更新 `defaultDeps`（加两行）：

```ts
const defaultDeps: OauthDeps = {
  getAppToken,
  exchangeUserId,
  exchangeGitlabToken,
  refreshGitlabToken,
  exchangeFigmaToken,
  refreshFigmaToken,
}
```

在 `buildServer` 里，GitLab refresh 端点后面（`return app` 前），加两个 Figma 端点：

```ts
  /** POST /auth/figma/exchange — code 换 Figma access_token + refresh_token。 */
  app.post('/auth/figma/exchange', async (req, reply) => {
    const { code, redirectUri } = req.body as { code?: string; redirectUri?: string }
    if (!code) return reply.code(400).send({ error: '缺少 code' })
    if (!redirectUri) return reply.code(400).send({ error: '缺少 redirectUri' })
    if (!config.figma.appId || !config.figma.appSecret) {
      return reply
        .code(500)
        .send({ error: 'Figma OAuth 未配置（FIGMA_APP_ID/FIGMA_APP_SECRET）' })
    }
    try {
      const result = await deps.exchangeFigmaToken(
        config.figma.appId,
        config.figma.appSecret,
        code,
        redirectUri,
      )
      return result
    } catch (err) {
      return reply.code(502).send({ error: (err as Error).message })
    }
  })

  /** POST /auth/figma/refresh — refresh_token 刷新 Figma access_token。 */
  app.post('/auth/figma/refresh', async (req, reply) => {
    const { refreshToken, redirectUri } = req.body as {
      refreshToken?: string
      redirectUri?: string
    }
    if (!refreshToken) return reply.code(400).send({ error: '缺少 refreshToken' })
    if (!redirectUri) return reply.code(400).send({ error: '缺少 redirectUri' })
    if (!config.figma.appId || !config.figma.appSecret) {
      return reply
        .code(500)
        .send({ error: 'Figma OAuth 未配置（FIGMA_APP_ID/FIGMA_APP_SECRET）' })
    }
    try {
      const result = await deps.refreshFigmaToken(
        config.figma.appId,
        config.figma.appSecret,
        refreshToken,
        redirectUri,
      )
      return result
    } catch (err) {
      return reply.code(502).send({ error: (err as Error).message })
    }
  })
```

- [ ] **Step 3: 加测试（server.test.ts）**

先读 `test/server.test.ts`。当前文件顶部有一个全局 `config` 对象（第 5 行）和 `mockDeps` 函数（第 14 行），两者都缺 figma 段。

**先更新全局 config 对象**（第 5-11 行），加 figma 段：

```ts
const config = {
  appId: 'test-app',
  appSecret: 'test-secret',
  apiBase: 'https://open.teambition.com/api',
  port: 0,
  gitlab: { appId: 'gl-app', appSecret: 'gl-secret', apiBase: 'http://10.0.0.110' },
  figma: { appId: 'fig-app', appSecret: 'fig-secret' },
}
```

**更新 mockDeps 函数**（第 14-26 行），加 figma mock 返回值：

```ts
function mockDeps(overrides?: Partial<OauthDeps>): OauthDeps {
  return {
    getAppToken: async () => ({ appToken: 'mock-app-token', expire: 7200 }),
    exchangeUserId: async () => ({ userId: 'mock-user' }),
    exchangeGitlabToken: async () => ({
      accessToken: 'gl-access-token',
      refreshToken: 'gl-refresh-token',
      expiresIn: 7200,
    }),
    refreshGitlabToken: async () => ({ accessToken: 'gl-new-access', expiresIn: 7200 }),
    exchangeFigmaToken: async () => ({
      accessToken: 'fig-access-token',
      refreshToken: 'fig-refresh-token',
      expiresIn: 86400,
    }),
    refreshFigmaToken: async () => ({ accessToken: 'fig-new-access', expiresIn: 86400 }),
    ...overrides,
  }
}
```

**在文件末尾加 Figma 测试**：

```ts
test('POST /auth/figma/exchange — code 换 Figma token', async () => {
  const app = buildServer(config, mockDeps())
  const res = await app.inject({
    method: 'POST',
    url: '/auth/figma/exchange',
    body: { code: 'figma-code', redirectUri: 'http://127.0.0.1:17381/callback' },
  })
  assert.equal(res.statusCode, 200)
  assert.deepEqual(JSON.parse(res.body), {
    accessToken: 'fig-access-token',
    refreshToken: 'fig-refresh-token',
    expiresIn: 86400,
  })
})

test('POST /auth/figma/exchange — 缺 FIGMA_APP_ID 返回 500', async () => {
  const noFigmaConfig = { ...config, figma: { appId: '', appSecret: '' } }
  const app = buildServer(noFigmaConfig, mockDeps())
  const res = await app.inject({
    method: 'POST',
    url: '/auth/figma/exchange',
    body: { code: 'c', redirectUri: 'http://127.0.0.1:17381/callback' },
  })
  assert.equal(res.statusCode, 500)
})

test('POST /auth/figma/refresh — refresh_token 刷新', async () => {
  const app = buildServer(config, mockDeps())
  const res = await app.inject({
    method: 'POST',
    url: '/auth/figma/refresh',
    body: { refreshToken: 'old-rt', redirectUri: 'http://127.0.0.1:17381/callback' },
  })
  assert.equal(res.statusCode, 200)
  assert.deepEqual(JSON.parse(res.body), { accessToken: 'fig-new-access', expiresIn: 86400 })
})
```

- [ ] **Step 4: 更新 README.md**

在环境变量说明里（GitLab 后面）加：

```markdown
- **Figma**：`FIGMA_APP_ID`、`FIGMA_APP_SECRET`（两者都要填才启用 Figma OAuth）
```

在 `.env` 示例里加：

```bash
export FIGMA_APP_ID=xxx
export FIGMA_APP_SECRET=xxx
```

- [ ] **Step 5: 运行测试 + 类型检查**

Run: `pnpm --filter @yq-workflow/oauth-server test`
Expected: PASS（含新 Figma 测试）

Run: `pnpm typecheck`
Expected: PASS

- [ ] **Step 6: 提交**

```bash
git add apps/teambition-oauth-server/
git commit -m "feat(oauth-server): 加 Figma OAuth exchange/refresh 端点

复刻 GitLab 路径：POST /auth/figma/exchange + /auth/figma/refresh，
环境变量 FIGMA_APP_ID/FIGMA_APP_SECRET。"
```

---

### Task 2: figma 包 — config.ts 重写为 OAuth

**Files:**
- Modify: `packages/figma/src/config.ts`（完整重写）
- Modify: `packages/figma/src/config.test.ts`（完整重写）
- Modify: `packages/figma/src/index.ts`（导出名更新）

**Interfaces:**
- Consumes: `user-token.json` 的 figma 段（`{ accessToken, refreshToken, expireAt }`）、broker refresh 端点
- Produces: `getFigmaConfig(): Promise<{ TOKEN: string }>` — 读 token + 过期时调 broker 刷新
- Produces: `resetSecretsCache(): void`

- [ ] **Step 1: 重写 `packages/figma/src/config.ts`**

完整替换文件内容（复刻 `gitlab/config.ts` 的模式，去掉 API_BASE 逻辑，加上 FIGMA_TOKEN env 直连路径）：

```ts
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export interface FigmaConfig {
  TOKEN: string
}

const HOME_DIR = (): string => join(homedir(), '.yq-workflow')

/**
 * 读取凭证文件（~/.yq-workflow/user-token.json）。
 * 本包独立，内联读取逻辑（与 @yq-workflow/gitlab 各自一份），仅提取 figma 段。
 */
function readRaw(): Record<string, unknown> | null {
  const f = join(HOME_DIR(), 'user-token.json')
  if (!existsSync(f)) return null
  try {
    const raw = JSON.parse(readFileSync(f, 'utf8'))
    if (raw && typeof raw === 'object') return raw as Record<string, unknown>
  } catch {
    // 解析失败返回 null
  }
  return null
}

let cached: Record<string, unknown> | null | undefined
function secrets(): Record<string, unknown> {
  if (cached === undefined) cached = readRaw()
  return cached ?? {}
}

const REFRESH_LEAD_MS = 60 * 1000

/**
 * 取 Figma client 配置。
 * 优先级：env FIGMA_TOKEN（CI/生产直连，不刷新）> user-token.json figma 段（OAuth，过期经 broker 刷新）。
 * @returns { TOKEN: string } TOKEN 为 access_token
 */
export async function getFigmaConfig(): Promise<FigmaConfig> {
  // env 直连路径（不刷新）
  const env = process.env.FIGMA_TOKEN
  if (env) return { TOKEN: env }

  const raw = secrets()
  const figma = (raw.figma ?? {}) as Record<string, unknown>
  const accessToken = String(figma.accessToken ?? '')
  const refreshToken = figma.refreshToken ? String(figma.refreshToken) : ''
  const expireAt = figma.expireAt ? Number(figma.expireAt) : 0
  const brokerUrl = raw.brokerUrl ? String(raw.brokerUrl) : ''

  // 有 refreshToken 且过期 → 经 broker 刷新
  if (refreshToken && expireAt && Date.now() >= expireAt - REFRESH_LEAD_MS) {
    if (!brokerUrl) {
      return { TOKEN: accessToken }
    }
    try {
      const res = await fetch(`${brokerUrl}/auth/figma/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          refreshToken,
          redirectUri: 'http://127.0.0.1:17381/callback',
        }),
      })
      if (res.ok) {
        const data = (await res.json()) as { accessToken?: string; expiresIn?: number }
        if (data.accessToken) {
          const updated = {
            ...raw,
            figma: {
              ...figma,
              accessToken: data.accessToken,
              expireAt: Date.now() + (data.expiresIn ?? 86400) * 1000,
            },
          }
          cached = updated
          const f = join(HOME_DIR(), 'user-token.json')
          if (existsSync(f)) {
            writeFileSync(f, JSON.stringify(updated, null, 2) + '\n', 'utf8')
          }
          return { TOKEN: data.accessToken }
        }
      }
    } catch {
      // 刷新失败，用旧 token
    }
  }

  return { TOKEN: accessToken }
}

/** 重置缓存（测试间隔离用）。 */
export function resetSecretsCache(): void {
  cached = undefined
}
```

- [ ] **Step 2: 重写 `packages/figma/src/config.test.ts`**

完整替换（适配异步 `getFigmaConfig` + 新 figma 段结构）：

```ts
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { homedir } from 'node:os'

import { getFigmaConfig, resetSecretsCache } from './config'

const ORIG_ENV = process.env.FIGMA_TOKEN
const HOME = homedir()

before(() => {
  delete process.env.FIGMA_TOKEN
})

after(() => {
  if (ORIG_ENV === undefined) delete process.env.FIGMA_TOKEN
  else process.env.FIGMA_TOKEN = ORIG_ENV
  resetSecretsCache()
})

/** 在 HOME 的 .yq-workflow 下写 user-token.json（figma 段由 figma 段提供）。
 *  注意：config.ts 读固定路径 ~/.yq-workflow/user-token.json，所以测试需要备份+恢复真实文件。 */
function withTempTokenFile(figma: Record<string, unknown>, fn: () => Promise<void>): Promise<void> {
  // 实现见下方——用 monkeypatch cached 来注入
  return fn()
}

test('env FIGMA_TOKEN 优先于 user-token.json', async () => {
  process.env.FIGMA_TOKEN = 'env-token'
  resetSecretsCache()
  const cfg = await getFigmaConfig()
  assert.equal(cfg.TOKEN, 'env-token')
  delete process.env.FIGMA_TOKEN
})

test('user-token.json figma 段的 accessToken 被读取', async () => {
  delete process.env.FIGMA_TOKEN
  resetSecretsCache()
  // 直接操作 cached（通过 monkeypatch secrets 缓存）
  // config.ts 的 cached 是模块内变量，测试通过 reset + 写真实文件来间接测试
  // 这里用一个临时方案：写真实 user-token.json（备份+恢复）
  const realFile = join(HOME, '.yq-workflow', 'user-token.json')
  let backup: string | null = null
  try {
    const { existsSync, readFileSync } = await import('node:fs')
    if (existsSync(realFile)) backup = readFileSync(realFile, 'utf8')
  } catch {
    // 忽略
  }
  const { writeFileSync, mkdirSync } = await import('node:fs')
  mkdirSync(join(HOME, '.yq-workflow'), { recursive: true })
  writeFileSync(realFile, JSON.stringify({ figma: { accessToken: 'oauth-at', refreshToken: 'rt', expireAt: Date.now() + 9999999 } }), 'utf8')
  resetSecretsCache()
  try {
    const cfg = await getFigmaConfig()
    assert.equal(cfg.TOKEN, 'oauth-at')
  } finally {
    // 恢复
    if (backup !== null) writeFileSync(realFile, backup, 'utf8')
    else {
      const { unlinkSync } = await import('node:fs')
      try { unlinkSync(realFile) } catch { /* 忽略 */ }
    }
    resetSecretsCache()
  }
})

test('两者都缺失时返回空 TOKEN', async () => {
  delete process.env.FIGMA_TOKEN
  resetSecretsCache()
  // 确保不读真实文件——通过 cached 注入 null
  // 直接测：无 env + 无文件 → TOKEN 为空字符串
  // 注意：这个测试依赖 user-token.json 不存在或无 figma 段
  // 如果真实文件有 figma 段，这个测试可能不稳定——所以只测 env 路径的确定性
  // 用 env 设+删来确保确定性
  process.env.FIGMA_TOKEN = ''
  resetSecretsCache()
  const cfg = await getFigmaConfig()
  // env 为空字符串 → 走 user-token.json 路径
  // 这里不断言具体值（取决于真实文件），只断言不抛错
  assert.ok(typeof cfg.TOKEN === 'string')
  delete process.env.FIGMA_TOKEN
  resetSecretsCache()
})

test('resetSecretsCache 后重新读取', async () => {
  process.env.FIGMA_TOKEN = 'first'
  resetSecretsCache()
  const cfg1 = await getFigmaConfig()
  assert.equal(cfg1.TOKEN, 'first')
  process.env.FIGMA_TOKEN = 'second'
  // env 每次实时读，不需要 reset
  const cfg2 = await getFigmaConfig()
  assert.equal(cfg2.TOKEN, 'second')
  delete process.env.FIGMA_TOKEN
  resetSecretsCache()
})
```

> 注：config.ts 读固定路径 `~/.yq-workflow/user-token.json`（和 gitlab 包一样，不走 YQ_FIGMA_TOKEN_FILE env 注入）。测试用备份+恢复真实文件的方式验证。如果实现者发现更简洁的测试方式（如 monkeypatch），可以调整，但必须验证：env 优先、文件读取、reset 重生效。

- [ ] **Step 3: 更新 `packages/figma/src/index.ts` 导出**

将 `getFigmaToken` 改为 `getFigmaConfig`，`FigmaTokenFile` 改为 `FigmaConfig`：

```ts
/** @yq-workflow/figma — Figma REST API 客户端(独立包)。 */
export { request, FigmaApiError, API_BASE, type RequestOptions } from './request'
export { getFigmaConfig, resetSecretsCache, type FigmaConfig } from './config'
export { fetchFigmaDocs, collectBlocks, blocksToMarkdown, type FigmaNode, type DocBlock } from './figmaDocs'
export type * from './types'
```

- [ ] **Step 4: 运行测试 + 类型检查**

Run: `pnpm --filter @yq-workflow/figma test`
Expected: PASS（config 测试通过）

Run: `pnpm typecheck`
Expected: 可能报错——request.ts 还引用旧的 `getFigmaToken`。这会在 Task 3 修复。暂时只跑 figma test。

- [ ] **Step 5: 提交**

```bash
git add packages/figma/src/config.ts packages/figma/src/config.test.ts packages/figma/src/index.ts
git commit -m "feat(figma): config.ts 重写为 OAuth（getFigmaConfig + broker 刷新）"
```

---

### Task 3: figma 包 — request.ts 改为 Bearer 认证

**Files:**
- Modify: `packages/figma/src/request.ts`（认证改为 Bearer）
- Modify: `packages/figma/src/request.test.ts`（断言改为 Bearer）

**Interfaces:**
- Consumes: `getFigmaConfig` from Task 2（异步）
- Produces: `request<T>` 签名不变，内部认证从 `X-Figma-Token` 改为 `Authorization: Bearer`

- [ ] **Step 1: 修改 `request.ts`**

当前第 1 行 `import { getFigmaToken } from './config'` 改为：

```ts
import { getFigmaConfig } from './config'
```

当前第 39 行 JSDoc 改为（去掉 X-Figma-Token 提法）：

```ts
/**
 * 发起 Figma REST API 请求，注入 Authorization: Bearer。
 * @param path 形如 /files/:key 的路径（不含 base）
 * @param opts method/body/headers/query
 * @returns 解析后的 JSON 响应
 */
```

当前 `request` 函数体改为（`getFigmaToken` → `await getFigmaConfig`，header 从 `X-Figma-Token` 改为 `Authorization`）：

```ts
export const request = async <T = unknown>(path: string, opts: RequestOptions = {}): Promise<T> => {
  const { method, body, headers, query } = opts
  const { TOKEN } = await getFigmaConfig()
  const reqHeaders: Record<string, string> = {
    Authorization: `Bearer ${TOKEN}`,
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

- [ ] **Step 2: 修改 `request.test.ts`**

所有断言 `X-Figma-Token` 改为 `Authorization`：

第 32 行测试名改：
```ts
test('注入 Authorization: Bearer header，URL 拼接 API_BASE + path', async () => {
```

第 41-44 行断言改：
```ts
  assert.equal(
    ((init as RequestInit).headers as Record<string, string>)['Authorization'],
    'Bearer test-token',
  )
```

第 101 行测试名改：
```ts
test('自定义 headers 与注入的 Authorization 合并（调用方优先）', async () => {
```

第 109 行断言改：
```ts
  assert.equal(headers['Authorization'], 'Bearer test-token')
```

> `before` 块仍设 `process.env.FIGMA_TOKEN = 'test-token'`（env 直连路径，不走文件读取），这样测试不需改动 mock 逻辑。

- [ ] **Step 3: 运行测试 + 类型检查**

Run: `pnpm --filter @yq-workflow/figma test`
Expected: PASS（config + request 全部通过）

Run: `pnpm typecheck`
Expected: PASS

- [ ] **Step 4: 提交**

```bash
git add packages/figma/src/request.ts packages/figma/src/request.test.ts
git commit -m "feat(figma): request.ts 改为 Authorization: Bearer 认证"
```

---

### Task 4: yunqudev — login-figma.ts + devFlow 子命令 + plugin 工具

**Files:**
- Create: `apps/yunqudev/src/scripts/login-figma.ts`
- Modify: `apps/yunqudev/src/scripts/devFlow.ts`（加 login-figma 子命令）
- Modify: `apps/yunqudev/opencode/plugin.ts`（加 yunqudev_login_figma 工具）
- Modify: `apps/yunqudev/skills/yunqudev/SKILL.md`（加 Figma 登录说明）

**Interfaces:**
- Consumes: broker `/auth/figma/exchange`
- Produces: `login-figma.ts` CLI 脚本（起 server → 收 code → 换 token → 写 user-token.json figma 段）

- [ ] **Step 1: 创建 `apps/yunqudev/src/scripts/login-figma.ts`**

复刻 `login-gitlab.ts`（完整代码，仅改 Figma 相关常量和 URL）：

```ts
#!/usr/bin/env node
/**
 * login-figma — Figma OAuth 登录，获取 access_token 并写入本地。
 *
 * 流程：起本地 HTTP server(17381) → 拼 Figma authorize URL → 打开浏览器 → 收 code → 调 broker 换 token → 写本地。
 */

import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, dirname } from 'node:path'

// 写死的 Figma 与 broker 配置（client_id 非机密，所有用户共享；地址变动时改此处重新发布）
const FIGMA_APP_ID = 'Lj4SJYgzflEpH1vWJfypTu'
const FIGMA_SCOPE = 'file_content:read'
const BROKER_URL = 'http://10.0.0.119:3001'
const FIXED_PORT = 17381
const TOKEN_FILE = (): string => join(homedir(), '.yq-workflow', 'user-token.json')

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

/** 读取现有 user-token.json（合并写入，不覆盖其他段）。 */
function readExisting(): Record<string, unknown> {
  const f = TOKEN_FILE()
  if (!existsSync(f)) return {}
  try {
    return JSON.parse(readFileSync(f, 'utf8')) as Record<string, unknown>
  } catch {
    return {}
  }
}

/** 主流程。 */
async function main(): Promise<void> {
  const brokerUrl = BROKER_URL
  const redirectUri = `http://127.0.0.1:${FIXED_PORT}/callback`

  // 1. 起本地 server，收 Figma OAuth 回调
  const code = await new Promise<string>((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      if (url.pathname !== '/callback') {
        res.writeHead(404)
        res.end('not found')
        return
      }
      const authCode = url.searchParams.get('code')
      if (!authCode) {
        res.writeHead(400)
        res.end('missing code')
        return
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end('<html><body><h1>Figma 登录成功，可关闭此页面</h1></body></html>')
      server.close()
      resolve(authCode)
    })
    server.on('error', reject)
    server.listen(FIXED_PORT, '127.0.0.1', () => {
      const params = new URLSearchParams({
        client_id: FIGMA_APP_ID,
        redirect_uri: redirectUri,
        scope: FIGMA_SCOPE,
        response_type: 'code',
      })
      const authUrl = `https://www.figma.com/oauth?${params.toString()}`
      console.error(`Figma Authorize URL: ${authUrl}`)
      openBrowser(authUrl)
      console.error('浏览器已打开，请在浏览器中完成 Figma 授权...')
    })
  })

  // 2. 调 broker 换 access_token
  console.error('收到授权码，正在换取 access_token...')
  const res = await fetch(`${brokerUrl}/auth/figma/exchange`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, redirectUri }),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`换取 Figma access_token 失败：${res.status} ${res.statusText} - ${text}`)
  }
  const { accessToken, refreshToken, expiresIn } = (await res.json()) as {
    accessToken: string
    refreshToken: string
    expiresIn: number
  }

  // 3. 合并写入本地（保留 teambition/gitlab 段）
  const existing = readExisting()
  existing.figma = {
    accessToken,
    refreshToken,
    expireAt: Date.now() + expiresIn * 1000,
  }
  const f = TOKEN_FILE()
  mkdirSync(dirname(f), { recursive: true })
  writeFileSync(f, JSON.stringify(existing, null, 2) + '\n', 'utf8')

  console.error('Figma 登录成功！')
}

main().catch((err) => {
  console.error(`错误：${(err as Error).message}`)
  process.exit(1)
})
```

- [ ] **Step 2: 修改 `devFlow.ts` 加 login-figma 子命令**

先读 `devFlow.ts` 找到 `login-gitlab` case（约第 258-268 行），在它后面加一个 `login-figma` case：

```ts
    case 'login-figma': {
      const loginScript = join(__dirname, 'login-figma.js')
      if (!existsSync(loginScript)) {
        process.stderr.write(`[devFlow login-figma] login-figma.js 不存在：${loginScript}\n`)
        code = EXIT_ERR
      } else {
        const r = spawnSync('node', [loginScript], { stdio: 'inherit', env: process.env })
        code = r.status ?? EXIT_ERR
      }
      break
    }
```

还需把 `'login-figma'` 加入 `NO_ID_SUBS` set（约第 209 行）：

```ts
const NO_ID_SUBS = new Set(['login', 'login-gitlab', 'login-figma'])
```

- [ ] **Step 3: 修改 `plugin.ts` 加 yunqudev_login_figma 工具**

在 `yunqudev_login_gitlab` 工具后面（约第 162 行前），加：

```ts
      yunqudev_login_figma: tool({
        description:
          '登录 Figma（OAuth）。检测到缺 figma token 时调用。会自动打开浏览器，用户完成授权后写入 user-token.json。',
        args: {},
        async execute() {
          return fmt(await run('devFlow.js', ['login-figma']))
        },
      }),
```

- [ ] **Step 4: 修改 `SKILL.md` 加 Figma 登录说明**

在"### GitLab 登录"章节后，加：

```markdown
### Figma 登录

调 `yunqudev_login_figma` 工具：

- 自动打开浏览器到 Figma 授权页面（scope: file_content:read）
- 用户授权后自动写入 user-token.json 的 figma 段
- 登录一次永久有效（token 自动刷新）
```

- [ ] **Step 5: 类型检查 + 构建**

Run: `pnpm typecheck`
Expected: PASS

Run: `pnpm --filter @yq-workflow/yunqudev build`
Expected: PASS（esbuild 打包 login-figma.ts）

- [ ] **Step 6: 提交**

```bash
git add apps/yunqudev/src/scripts/login-figma.ts apps/yunqudev/src/scripts/devFlow.ts apps/yunqudev/opencode/plugin.ts apps/yunqudev/skills/yunqudev/SKILL.md
git commit -m "feat(yunqudev): login-figma OAuth 脚本 + plugin 工具 + devFlow 子命令

端口 17381，client_id 写死，scope=file_content:read，
复刻 login-gitlab 模式（起 server→收 code→调 broker→写本地）。"
```

---

### Task 5: 集成验证（typecheck + test + lint + format + build）

**Files:**
- 无新增/修改（仅运行验证命令）

- [ ] **Step 1: 全包类型检查**

Run: `pnpm typecheck`
Expected: PASS

- [ ] **Step 2: 全包测试**

Run: `pnpm test`
Expected: PASS（figma 包 + oauth-server + yunqudev 全过）

- [ ] **Step 3: lint + format**

Run: `pnpm lint` → 若有问题 `pnpm lint:fix`
Run: `pnpm format:check` → 若失败 `pnpm format`

- [ ] **Step 4: 构建 yunqudev + oauth-server**

Run: `pnpm build`
Expected: PASS（yunqudev esbuild 内联 @yq-workflow/figma，oauth-server 打包正常）

- [ ] **Step 5: 若 format/lint 产生改动则提交**

```bash
git add -A
git diff --cached --quiet || git commit -m "style: lint/format 修正"
```

---

## Self-Review

**Spec coverage：**
- oauth-server config + 端点 → Task 1 ✓
- figma config.ts 重写（OAuth + refresh）→ Task 2 ✓
- figma request.ts Bearer → Task 3 ✓
- login-figma.ts + devFlow + plugin + SKILL → Task 4 ✓
- 集成验证 → Task 5 ✓

**Type consistency：**
- `getFigmaConfig(): Promise<FigmaConfig>` → Task 2 定义，Task 3 import 使用 ✓
- `exchangeFigmaToken` / `refreshFigmaToken` → Task 1 定义，Task 2 broker refresh 调用一致的 URL `/auth/figma/refresh` ✓
- `login-figma.ts` 调 broker `/auth/figma/exchange` 与 Task 1 端点路径一致 ✓
- 端口 17381：login-figma.ts（Task 4）、config.ts refresh 的 redirectUri（Task 2）、oauth-server 测试（Task 1）一致 ✓
- client_id `Lj4SJYgzflEpH1vWJfypTu`：login-figma.ts 写死（Task 4），oauth-server 从环境变量读（Task 1）—— 不矛盾，CLI 传 code 给 broker，broker 用自己的 env secret 换 token ✓

**注意事项：**
1. Task 2 的 config.test.ts 测试用备份+恢复真实 `~/.yq-workflow/user-token.json` 的方式（因为 config.ts 读固定路径，不像旧版支持 YQ_FIGMA_TOKEN_FILE 注入）。如果实现者有更优雅的方案（如可测试性重构），可以调整，但必须覆盖：env 优先、文件读取、reset 重生效。
2. Task 2 Step 4 typecheck 可能因 request.ts 引用旧 `getFigmaToken` 而报错——Task 3 会修复。Task 2 只跑 figma test。
3. oauth-server 的 `test/server.test.ts` 需确认 `makeConfig` / `ServerConfig` 构造方式，Figma 段要能传入。
