# 钉钉 OAuth 集成 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 扩展 teambition-oauth-server broker 和 yunqudev plugin，支持钉钉企业内部应用 OAuth2 登录，获取 userAccessToken 并写入本地 user-token.json，为后续钉钉工作通知铺路。

**Architecture:** 裸 fetch 模式（不引入 @alicloud/dingtalk SDK），与现有 GitLab/Figma OAuth 完全同构。broker 侧加两个端点（exchange + refresh），plugin 侧加一个 login 脚本 + 一个工具注册。

**Tech Stack:** TypeScript ESM, fastify (broker), node --test, esbuild, 裸 fetch

## Global Constraints

- 全包 ESM（`"type": "module"`），Node ≥20
- 所有源码 `.ts`，函数签名写 JSDoc
- OAuth 字段命名：broker 对外统一 `accessToken`/`refreshToken`/`expiresIn`（与 GitLab/Figma 一致）
- 钉钉 v1.0 端点：`POST https://api.dingtalk.com/v1.0/oauth2/userAccessToken`
- 钉钉凭证字段：`clientId`/`clientSecret`（对应 appKey/appSecret），授权码参数名 `authCode`
- 不引入 `@alicloud/dingtalk` SDK
- plugin 端口 `17382`（TB=17380, GitLab=8765, Figma=17381）
- broker 地址 `http://10.0.0.119:3001`
- 钉钉 authorize 域名 `https://login.dingtalk.com/oauth2/auth`

---

### Task 1: broker — oauth.ts 新增钉钉换/刷 token 函数

**Files:**
- Modify: `apps/teambition-oauth-server/src/oauth.ts`（末尾追加）
- Test: `apps/teambition-oauth-server/test/oauth.test.ts`

**Interfaces:**
- Produces: `exchangeDingtalkToken(appKey, appSecret, authCode)` → `Promise<{ accessToken, refreshToken, expiresIn }>`；`refreshDingtalkToken(appKey, appSecret, refreshToken)` → `Promise<{ accessToken, expiresIn }>`

- [ ] **Step 1: 写失败测试（追加到 oauth.test.ts 末尾）**

```ts
import { exchangeDingtalkToken, refreshDingtalkToken } from '../src/oauth'

test('exchangeDingtalkToken 正确发送 clientId/clientSecret + authCode，解析响应', async () => {
  const mocked = mockFetch({ accessToken: 'dt-access', refreshToken: 'dt-refresh', expireIn: 7200 })
  const result = await exchangeDingtalkToken('dt-key', 'dt-secret', 'auth-code-1')
  assert.equal(result.accessToken, 'dt-access')
  assert.equal(result.refreshToken, 'dt-refresh')
  assert.equal(result.expiresIn, 7200)
  const call = mocked.mock.calls[0]
  assert.equal(call.arguments[0], 'https://api.dingtalk.com/v1.0/oauth2/userAccessToken')
  const opts = call.arguments[1] as RequestInit
  assert.deepEqual(JSON.parse(opts.body as string), {
    clientId: 'dt-key',
    clientSecret: 'dt-secret',
    code: 'auth-code-1',
    grantType: 'authorization_code',
  })
})

test('exchangeDingtalkToken 失败时抛错（含响应体）', async () => {
  mockFetch({ message: 'invalid code' }, false, 'Bad Request')
  await assert.rejects(exchangeDingtalkToken('k', 's', 'bad'), /invalid code/)
})

test('refreshDingtalkToken 正确发送 refreshToken，解析响应', async () => {
  const mocked = mockFetch({ accessToken: 'dt-new-access', expireIn: 7200 })
  const result = await refreshDingtalkToken('dt-key', 'dt-secret', 'dt-refresh')
  assert.equal(result.accessToken, 'dt-new-access')
  assert.equal(result.expiresIn, 7200)
  const call = mocked.mock.calls[0]
  assert.equal(call.arguments[0], 'https://api.dingtalk.com/v1.0/oauth2/userAccessToken')
  const opts = call.arguments[1] as RequestInit
  assert.deepEqual(JSON.parse(opts.body as string), {
    clientId: 'dt-key',
    clientSecret: 'dt-secret',
    refreshToken: 'dt-refresh',
    grantType: 'refresh_token',
  })
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @yq-workflow/teambition-oauth-server test`
Expected: FAIL — `exchangeDingtalkToken is not a function`（函数还未导出）

- [ ] **Step 3: 实现（追加到 oauth.ts 末尾）**

```ts
/** exchangeDingtalkToken 的返回。 */
interface DingtalkTokenResult {
  accessToken: string
  refreshToken: string
  expiresIn: number
}

/**
 * 用 appKey + appSecret + authCode 换取钉钉用户 token（POST /v1.0/oauth2/userAccessToken, grantType=authorization_code）。
 * @returns { accessToken, refreshToken, expiresIn }
 */
export async function exchangeDingtalkToken(
  appKey: string,
  appSecret: string,
  authCode: string,
): Promise<DingtalkTokenResult> {
  const res = await fetch('https://api.dingtalk.com/v1.0/oauth2/userAccessToken', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId: appKey, clientSecret: appSecret, code: authCode, grantType: 'authorization_code' }),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`换取钉钉 accessToken 失败：${res.status} ${res.statusText} - ${text}`)
  }
  const data = (await res.json()) as {
    accessToken?: string
    refreshToken?: string
    expireIn?: number
  }
  if (!data.accessToken) throw new Error('换取钉钉 accessToken 失败：响应缺少 accessToken')
  return {
    accessToken: data.accessToken,
    refreshToken: data.refreshToken ?? '',
    expiresIn: data.expireIn ?? 7200,
  }
}

/** refreshDingtalkToken 的返回。 */
interface DingtalkRefreshResult {
  accessToken: string
  expiresIn: number
}

/**
 * 用 refreshToken 刷新钉钉用户 token（POST /v1.0/oauth2/userAccessToken, grantType=refresh_token）。
 * @returns { accessToken, expiresIn }
 */
export async function refreshDingtalkToken(
  appKey: string,
  appSecret: string,
  refreshToken: string,
): Promise<DingtalkRefreshResult> {
  const res = await fetch('https://api.dingtalk.com/v1.0/oauth2/userAccessToken', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId: appKey, clientSecret: appSecret, refreshToken, grantType: 'refresh_token' }),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`刷新钉钉 accessToken 失败：${res.status} ${res.statusText} - ${text}`)
  }
  const data = (await res.json()) as { accessToken?: string; expireIn?: number }
  if (!data.accessToken) throw new Error('刷新钉钉 accessToken 失败：响应缺少 accessToken')
  return { accessToken: data.accessToken, expiresIn: data.expireIn ?? 7200 }
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm --filter @yq-workflow/teambition-oauth-server test`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add apps/teambition-oauth-server/src/oauth.ts apps/teambition-oauth-server/test/oauth.test.ts
git commit -m "feat(oauth-server): 新增钉钉 token 换/刷函数"
```

---

### Task 2: broker — config.ts + server.ts 加钉钉端点

**Files:**
- Modify: `apps/teambition-oauth-server/src/config.ts`
- Modify: `apps/teambition-oauth-server/src/server.ts`
- Test: `apps/teambition-oauth-server/test/server.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `exchangeDingtalkToken` / `refreshDingtalkToken`
- Produces: `POST /auth/dingtalk/exchange`、`POST /auth/dingtalk/refresh` 两个 HTTP 端点

- [ ] **Step 1: 写失败测试（追加到 server.test.ts）**

先在 server.test.ts 顶部的 config 对象补 `dingtalk` 段：

```ts
const config = {
  appId: 'test-app',
  appSecret: 'test-secret',
  apiBase: 'https://open.teambition.com/api',
  port: 0,
  gitlab: { appId: 'gl-app', appSecret: 'gl-secret', apiBase: 'http://10.0.0.110' },
  figma: { appId: 'fig-app', appSecret: 'fig-secret' },
  dingtalk: { appKey: 'dt-key', appSecret: 'dt-secret' },
}
```

在 mockDeps 函数里补两个 mock：

```ts
function mockDeps(overrides?: Partial<OauthDeps>): OauthDeps {
  return {
    // ... 现有 mock ...
    exchangeDingtalkToken: async () => ({
      accessToken: 'dt-access',
      refreshToken: 'dt-refresh',
      expiresIn: 7200,
    }),
    refreshDingtalkToken: async () => ({ accessToken: 'dt-new-access', expiresIn: 7200 }),
    ...overrides,
  }
}
```

追加测试用例（文件末尾）：

```ts
test('POST /auth/dingtalk/exchange 成功返回 token', async () => {
  const app = buildServer(config, mockDeps())
  const res = await app.inject({
    method: 'POST',
    url: '/auth/dingtalk/exchange',
    payload: { authCode: 'dt-code', redirectUri: 'http://127.0.0.1:17382/callback' },
  })
  assert.equal(res.statusCode, 200)
  assert.equal(res.json().accessToken, 'dt-access')
  assert.equal(res.json().refreshToken, 'dt-refresh')
})

test('POST /auth/dingtalk/exchange 缺 authCode 返回 400', async () => {
  const app = buildServer(config, mockDeps())
  const res = await app.inject({
    method: 'POST',
    url: '/auth/dingtalk/exchange',
    payload: { redirectUri: 'http://127.0.0.1:17382/callback' },
  })
  assert.equal(res.statusCode, 400)
})

test('POST /auth/dingtalk/refresh 成功返回新 token', async () => {
  const app = buildServer(config, mockDeps())
  const res = await app.inject({
    method: 'POST',
    url: '/auth/dingtalk/refresh',
    payload: { refreshToken: 'dt-refresh', redirectUri: 'http://127.0.0.1:17382/callback' },
  })
  assert.equal(res.statusCode, 200)
  assert.equal(res.json().accessToken, 'dt-new-access')
})

test('POST /auth/dingtalk/exchange 未配置凭证返回 500', async () => {
  const cfgNoDt = { ...config, dingtalk: { appKey: '', appSecret: '' } }
  const app = buildServer(cfgNoDt, mockDeps())
  const res = await app.inject({
    method: 'POST',
    url: '/auth/dingtalk/exchange',
    payload: { authCode: 'dt-code', redirectUri: 'http://127.0.0.1:17382/callback' },
  })
  assert.equal(res.statusCode, 500)
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @yq-workflow/teambition-oauth-server test`
Expected: FAIL — config 类型缺 `dingtalk`，或路由不存在返回 404

- [ ] **Step 3: 修改 config.ts — 加 dingtalk 段**

在 `ServerConfig` 接口加字段（figma 段后面）：

```ts
  dingtalk: {
    appKey: string
    appSecret: string
  }
```

在 `loadConfig()` 返回对象加（figma 后面）：

```ts
    dingtalk: {
      appKey: process.env.DINGTALK_APP_KEY || '',
      appSecret: process.env.DINGTALK_APP_SECRET || '',
    },
```

- [ ] **Step 4: 修改 server.ts — 加路由 + OauthDeps**

在 `OauthDeps` 接口加（refreshFigmaToken 后面）：

```ts
  exchangeDingtalkToken: typeof exchangeDingtalkToken
  refreshDingtalkToken: typeof refreshDingtalkToken
```

在 import 区（文件顶部 `import { getAppToken, exchangeUserId } from './oauth'`）改为：

```ts
import { getAppToken, exchangeUserId, exchangeDingtalkToken, refreshDingtalkToken } from './oauth'
```

在 `defaultDeps` 加：

```ts
  exchangeDingtalkToken,
  refreshDingtalkToken,
```

在 figma refresh 路由之后、`return app` 之前加两条路由（照抄 figma 那对，换字段名）：

```ts
  /** POST /auth/dingtalk/exchange — authCode 换钉钉 accessToken + refreshToken。 */
  app.post('/auth/dingtalk/exchange', async (req, reply) => {
    const { authCode, redirectUri } = req.body as { authCode?: string; redirectUri?: string }
    if (!authCode) return reply.code(400).send({ error: '缺少 authCode' })
    if (!redirectUri) return reply.code(400).send({ error: '缺少 redirectUri' })
    if (!config.dingtalk.appKey || !config.dingtalk.appSecret) {
      return reply
        .code(500)
        .send({ error: '钉钉 OAuth 未配置（DINGTALK_APP_KEY/DINGTALK_APP_SECRET）' })
    }
    try {
      const result = await deps.exchangeDingtalkToken(
        config.dingtalk.appKey,
        config.dingtalk.appSecret,
        authCode,
      )
      return result
    } catch (err) {
      return reply.code(502).send({ error: (err as Error).message })
    }
  })

  /** POST /auth/dingtalk/refresh — refreshToken 刷新钉钉 accessToken。 */
  app.post('/auth/dingtalk/refresh', async (req, reply) => {
    const { refreshToken, redirectUri } = req.body as {
      refreshToken?: string
      redirectUri?: string
    }
    if (!refreshToken) return reply.code(400).send({ error: '缺少 refreshToken' })
    if (!redirectUri) return reply.code(400).send({ error: '缺少 redirectUri' })
    if (!config.dingtalk.appKey || !config.dingtalk.appSecret) {
      return reply
        .code(500)
        .send({ error: '钉钉 OAuth 未配置（DINGTALK_APP_KEY/DINGTALK_APP_SECRET）' })
    }
    try {
      const result = await deps.refreshDingtalkToken(
        config.dingtalk.appKey,
        config.dingtalk.appSecret,
        refreshToken,
      )
      return result
    } catch (err) {
      return reply.code(502).send({ error: (err as Error).message })
    }
  })
```

- [ ] **Step 5: 跑测试确认通过**

Run: `pnpm --filter @yq-workflow/teambition-oauth-server test`
Expected: PASS（全量，含新增 4 个用例 + 既有用例不回归）

- [ ] **Step 6: 提交**

```bash
git add apps/teambition-oauth-server/src/config.ts apps/teambition-oauth-server/src/server.ts apps/teambition-oauth-server/test/server.test.ts
git commit -m "feat(oauth-server): 加钉钉 OAuth exchange/refresh 端点"
```

---

### Task 3: broker — README 更新

**Files:**
- Modify: `apps/teambition-oauth-server/README.md`

- [ ] **Step 1: 在端点表加两行（figma 那两行后面）**

```markdown
| POST | /auth/dingtalk/exchange | `{authCode, redirectUri}`   | `{accessToken, refreshToken, expiresIn}` |
| POST | /auth/dingtalk/refresh   | `{refreshToken, redirectUri}` | `{accessToken, expiresIn}`               |
```

- [ ] **Step 2: 在环境变量说明加钉钉段（Figma 行后面）**

```markdown
- **钉钉**：`DINGTALK_APP_KEY`、`DINGTALK_APP_SECRET`（两者都要填才启用钉钉 OAuth）
```

- [ ] **Step 3: 在 docker compose 示例的环境变量加两行**

```sh
export DINGTALK_APP_KEY=xxx
export DINGTALK_APP_SECRET=xxx
```

- [ ] **Step 4: 提交**

```bash
git add apps/teambition-oauth-server/README.md
git commit -m "docs(oauth-server): README 补钉钉 OAuth 端点与环境变量"
```

---

### Task 4: plugin — login-dingtalk.ts 脚本

**Files:**
- Create: `apps/yunqudev/src/scripts/login-dingtalk.ts`

**Interfaces:**
- Consumes: broker 的 `POST /auth/dingtalk/exchange`
- Produces: 写入 `~/.yq-workflow/user-token.json` 的 `dingtalk` 段（`{ accessToken, refreshToken, expireAt }`）

- [ ] **Step 1: 创建脚本（完整内容，基于 login-gitlab.ts 骨架）**

```ts
#!/usr/bin/env node
/**
 * login-dingtalk — 钉钉 OAuth 登录，获取 accessToken 并写入本地。
 *
 * 流程：起本地 HTTP server(17382) → 拼钉钉 authorize URL → 打开浏览器 → 收 authCode → 调 broker 换 token → 写本地。
 */

import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, dirname } from 'node:path'

// 写死的钉钉与 broker 配置（非机密，所有用户共享；地址变动时改此处重新发布）
const DINGTALK_APP_KEY = 'dingkgl8k6qd3axx2k8b'
const BROKER_URL = 'http://10.0.0.119:3001'
const FIXED_PORT = 17382
const TOKEN_FILE = (): string => join(homedir(), '.yq-workflow', 'user-token.json')

/** 平台无关打开浏览器。 */
function openBrowser(url: string): void {
  const cmd =
    process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start' : 'xdg-open'
  try {
    const child = spawn(cmd, [url], { detached: true, stdio: 'ignore' })
    child.on('error', () => {
      console.error(`无法自动打开浏览器，请手动访问：\n${url}`)
    })
    child.unref()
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

  // 1. 起本地 server，收钉钉 OAuth 回调
  const authCode = await new Promise<string>((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      if (url.pathname !== '/callback') {
        res.writeHead(404)
        res.end('not found')
        return
      }
      const code = url.searchParams.get('authCode')
      if (!code) {
        res.writeHead(400)
        res.end('missing authCode')
        return
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end('<html><body><h1>钉钉登录成功，可关闭此页面</h1></body></html>')
      server.close()
      resolve(code)
    })
    server.on('error', reject)
    server.listen(FIXED_PORT, '127.0.0.1', () => {
      const params = new URLSearchParams({
        client_id: DINGTALK_APP_KEY,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: 'openid',
        prompt: 'consent',
      })
      const authUrl = `https://login.dingtalk.com/oauth2/auth?${params.toString()}`
      console.error(`钉钉 Authorize URL: ${authUrl}`)
      openBrowser(authUrl)
      console.error('浏览器已打开，请在浏览器中完成钉钉授权...')
    })
  })

  // 2. 调 broker 换 accessToken
  console.error('收到授权码，正在换取 accessToken...')
  const res = await fetch(`${brokerUrl}/auth/dingtalk/exchange`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ authCode, redirectUri }),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`换取钉钉 accessToken 失败：${res.status} ${res.statusText} - ${text}`)
  }
  const { accessToken, refreshToken, expiresIn } = (await res.json()) as {
    accessToken: string
    refreshToken: string
    expiresIn: number
  }

  // 3. 合并写入本地（保留 teambition/gitlab/figma 段）
  const existing = readExisting()
  if (!existing.brokerUrl) {
    existing.brokerUrl = BROKER_URL
  }
  existing.dingtalk = {
    accessToken,
    refreshToken,
    expireAt: Date.now() + expiresIn * 1000,
  }
  const f = TOKEN_FILE()
  mkdirSync(dirname(f), { recursive: true })
  writeFileSync(f, JSON.stringify(existing, null, 2) + '\n', 'utf8')

  console.error('钉钉登录成功！')
}

main().catch((err) => {
  console.error(`错误：${(err as Error).message}`)
  process.exit(1)
})
```

- [ ] **Step 2: 确认会被自动收入 build**

build.ts L47-50 的 `collect('scripts')` 自动收集 `src/scripts/*.ts`，`login-dingtalk.ts` 会被自动打包，**无需改 build.ts**。

验证：`pnpm --filter @yq-workflow/yunqudev build`，确认 `dist/opencode/scripts/login-dingtalk.js` 生成。

- [ ] **Step 3: 提交**

```bash
git add apps/yunqudev/src/scripts/login-dingtalk.ts
git commit -m "feat(yunqudev): 新增 login-dingtalk OAuth 登录脚本"
```

---

### Task 5: plugin — devFlow.ts 分发 login-dingtalk 子命令

**Files:**
- Modify: `apps/yunqudev/src/scripts/devFlow.ts`（L289-303, L355-365 附近）

- [ ] **Step 1: 在 NO_ID_SUBS set 加 'login-dingtalk'**

将 L289：
```ts
const NO_ID_SUBS = new Set(['login', 'login-gitlab', 'login-figma'])
```
改为：
```ts
const NO_ID_SUBS = new Set(['login', 'login-gitlab', 'login-figma', 'login-dingtalk'])
```

- [ ] **Step 2: 在 usage 文本加一行**

将 L292 的用法字符串，`'  login-figma\n',` 后追加 `'  login-dingtalk\n',`。

- [ ] **Step 3: 在 switch 加 login-dingtalk case**

在 `case 'login-figma'` 块（L355-365）之后、`default:` 之前插入：

```ts
    case 'login-dingtalk': {
      const loginScript = join(__dirname, 'login-dingtalk.js')
      if (!existsSync(loginScript)) {
        process.stderr.write(`[devFlow login-dingtalk] login-dingtalk.js 不存在：${loginScript}\n`)
        code = EXIT_ERR
      } else {
        const r = spawnSync('node', [loginScript], { stdio: 'inherit', env: process.env })
        code = r.status ?? EXIT_ERR
      }
      break
    }
```

- [ ] **Step 4: 构建验证**

Run: `pnpm --filter @yq-workflow/yunqudev build`
Expected: 构建成功，`dist/opencode/scripts/devFlow.js` 含 login-dingtalk 分支

- [ ] **Step 5: 提交**

```bash
git add apps/yunqudev/src/scripts/devFlow.ts
git commit -m "feat(yunqudev): devFlow 分发 login-dingtalk 子命令"
```

---

### Task 6: plugin — plugin.ts 注册 yunqudev_login_dingtalk 工具

**Files:**
- Modify: `apps/yunqudev/opencode/plugin.ts`（L214 `yunqudev_login_figma` 工具后面）

- [ ] **Step 1: 在 yunqudev_login_figma 工具（L207-214）之后插入新工具**

```ts
      yunqudev_login_dingtalk: tool({
        description:
          '登录钉钉（OAuth）。检测到缺钉钉 token 时调用。会自动打开浏览器完成 OAuth，写入 user-token.json。',
        args: {},
        async execute() {
          return fmt(await run('devFlow.js', ['login-dingtalk']))
        },
      }),
```

- [ ] **Step 2: 构建验证**

Run: `pnpm --filter @yq-workflow/yunqudev build`
Expected: 构建成功，`dist/opencode/.opencode/plugins/yunqudev-plugin.js` 含 `yunqudev_login_dingtalk`

- [ ] **Step 3: 提交**

```bash
git add apps/yunqudev/opencode/plugin.ts
git commit -m "feat(yunqudev): 注册 yunqudev_login_dingtalk 工具"
```

---

### Task 7: 全量验证

**Files:** 无（仅运行命令）

- [ ] **Step 1: 全量类型检查**

Run: `pnpm typecheck`
Expected: PASS（全包 tsc --noEmit 无错）

- [ ] **Step 2: 全量测试**

Run: `pnpm test`
Expected: PASS（含 oauth-server 新增的钉钉用例）

- [ ] **Step 3: 全量构建**

Run: `pnpm build`
Expected: PASS（yunqudev dist/opencode/scripts/login-dingtalk.js + devFlow.js + plugin.js 均生成）

- [ ] **Step 4: lint + format**

Run: `pnpm lint && pnpm format`
Expected: PASS

- [ ] **Step 5: 如有格式改动，补提**

```bash
git add -A
git commit -m "chore: lint/format 钉钉 OAuth 集成" || echo "无改动"
```

---

## Self-Review 结果

**1. Spec 覆盖：**
- §OAuth 流程 → Task 1（换/刷函数）+ Task 2（端点）+ Task 4（脚本流程）
- §broker config.ts → Task 2 Step 3
- §broker oauth.ts → Task 1
- §broker server.ts → Task 2 Step 4
- §broker README → Task 3
- §plugin login-dingtalk.ts → Task 4
- §plugin esbuild 构建 → Task 4 Step 2（确认自动收入）
- §plugin plugin.ts 工具注册 → Task 6
- §测试 → Task 1（oauth 单元）+ Task 2（server 端点）
- §环境变量 → Task 2（config 读取）+ Task 3（文档）
- §user-token.json 结构 → Task 4 Step 1（写入 dingtalk 段）
- §钉钉后台回调配置 → 运维侧，不在代码范围（spec 已标注）
- 全覆盖，无遗漏。

**2. Placeholder 扫描：** 无 TBD/TODO/"类似 Task N"，所有代码块完整。

**3. 类型一致性：**
- broker 对外字段统一 `accessToken`/`refreshToken`/`expiresIn`（Task 1 返回值、Task 2 mock、Task 4 脚本读取一致）
- 钉钉 API 原始字段 `expireIn` 在 Task 1 函数内部映射为 `expiresIn`，对外不暴露 `expireIn`
- `authCode` 在 Task 2 路由入参、Task 4 脚本回调读取、broker 调用一致
- `config.dingtalk.{appKey, appSecret}` 在 Task 2 config/server/test 一致
