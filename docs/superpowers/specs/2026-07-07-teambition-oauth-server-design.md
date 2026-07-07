# Teambition OAuth Server + CLI 免登改造设计

- 日期：2026-07-07
- 分支：`feat/teambition-oauth-server`
- 状态：待审阅

## 1. 背景与目标

当前每个插件用户都在本地 `~/.yq-workflow/secrets.json` 存储完整的 Teambition 应用凭证（`APP_ID`/`APP_SECRET`/`ORG_ID`/`OPERATOR_ID`），其中 `APP_SECRET` 是应用机密，每个用户人手一份会导致：

- **不安全**：`APP_SECRET` 一旦从某用户机器泄漏，攻击者可冒充应用调用 Teambition 开放平台 API
- **不便民**：每个新用户都要找管理员索取 `APP_SECRET`，无法自助登录
- **运维重**：轮换 `APP_SECRET` 需通知所有用户更新本地凭证

本设计通过引入一个**中心化的 OAuth Server（持有 `APP_SECRET`）** + **CLI 本地 OAuth 流程**，让每个用户通过浏览器 SSO 一次性登录拿到自己的 `userAccessToken`，`APP_SECRET` 只存在于服务端。

### 目标

1. **安全**：`APP_SECRET` 只在 OAuth Server 的环境变量里，用户机器永不接触
2. **自助登录**：新用户在 opencode 里说「登录 Teambition」，agent 自动打开浏览器完成 SSO，无需找管理员
3. **直连 API**：CLI 日常调用 Teambition API 时直连（不经代理），只在登录和 token 过期刷新时访问 OAuth Server
4. **服务无状态**：OAuth Server 不持久化任何用户数据（token 只在 CLI 本地）

### 非目标

- webhook 服务（仍用旧 `APP_SECRET`）本次不改造，后续单独迁移
- 不代理 Teambition API 调用（CLI 拿到 token 后直连）
- 不做用户管理/审计/吊销（token 在用户本地，吊销靠用户自己删 user-token.json 或 TB 应用后台）

## 2. Teambition OAuth 流程（已确认）

### 端点（来自 Teambition 开放平台文档）

| 用途 | 方法/路径 | 关键参数 |
|------|-----------|----------|
| SSO 授权 | `GET https://open.teambition.com/api/oauth/sso` | `app_id`、`redirect_uri`、`state`，302 重定向到 `redirect_uri?code=X&state=Y` |
| 换 userAccessToken | `POST https://open.teambition.com/api/oauth/userAccessToken` | Header: `Authorization: Bearer <appToken>`；body: `{code, grantType:"authorization_code", expires}` |
| 刷新 accessToken | `POST https://open.teambition.com/api/oauth/userAccessToken` | Header: `Authorization: Bearer <appToken>`；body: `{refreshToken, grantType:"refresh_token"}` |
| 换 appToken（已有） | `POST https://open.teambition.com/api/appToken` | body: `{appId, appSecret}` |

**响应字段**（`/oauth/userAccessToken`）：
```json
{
  "result": {
    "accessToken": "...",
    "refreshToken": "...",      // 永久有效，直至用户退出登录
    "expires": 86400,            // accessToken 有效期（秒）
    "tokenType": "Bearer",
    "userId": "..."              // 登录用户 ID（取代旧 OPERATOR_ID）
  }
}
```

### 关键约束

- **安全域名**：Teambition 应用配置中需注册 `redirect_uri` 的域名为「安全域名」。文档明确支持 IP 形式，**包括 `127.0.0.1`**（含可选端口）。这意味着 **CLI 可以本地起临时 HTTP server 直接接收 SSO 回调**，无需 OAuth Server 充当回调中转。
- **刷新必须用 appToken**：`grantType:"refresh_token"` 仍需 `Authorization: Bearer <appToken>` 头，而 `appToken` 要用 `APP_SECRET` 换。因此 **accessToken 刷新必须经 OAuth Server**（CLI 无法独立刷新，因为不能持有 `APP_SECRET`）。
- **refreshToken 永久有效**：用户只需登录一次，后续无限刷新（除非用户在 TB 应用后台主动退出登录）。

## 3. 架构

### 3.1 三方职责

```
CLI/agent(用户机器)              OAuth Server(内网,持 APP_SECRET)       Teambition API
     │                                  │                                   │
     │ ① 起本地临时 HTTP server          │                                   │
     │  (127.0.0.1:随机端口)             │                                   │
     │                                  │                                   │
     │ ② 本地拼 SSO URL(app_id 写 CLI,  │                                   │
     │   redirect_uri=127.0.0.1:X/cb)   │                                   │
     │                                  │                                   │
     │ ③ spawn `open <ssoUrl>`           │                                   │
     │    (浏览器自动打开)                │                                   │
     │ ─────────────────────────────────────────────────────────────────►│
     │                                  │ ④ 用户登录 + 同意                  │
     │ ⑤ TB 302 → 127.0.0.1:X/callback?code=Y                            │
     │◄─────────────────────────────────────────────────────────────────│
     │                                  │                                   │
     │ ⑥ POST /auth/exchange {code}     │                                   │
     │─────────────────────────────────►│                                   │
     │                                  │ ⑦ 换 appToken(用 APP_SECRET)       │
     │                                  │──────────────────────────────────►│
     │                                  │ ⑧ 换 userAccessToken(用 code)      │
     │                                  │──────────────────────────────────►│
     │                                  │◄──accessToken+refreshToken+userId─│
     │ ⑨ 返回 token                      │                                   │
     │◄─────────────────────────────────│                                   │
     │                                  │                                   │
     │ ⑩ 写本地 user-token.json          │                                   │
     │  关闭临时 server                  │                                   │
     │                                  │                                   │
     │ ⑪ 日常 API(直连 TB,用 accessToken)│                                   │
     │──────────────────────────────────────────────────────────────────►│
     │                                  │                                   │
     │ ⑫ accessToken 过期刷新            │                                   │
     │ POST /auth/refresh {refreshToken}│                                   │
     │─────────────────────────────────►│                                   │
     │                                  │ 换 appToken+新 accessToken         │
     │                                  │──────────────────────────────────►│
     │◄──新 accessToken────────────────│                                   │
```

### 3.2 OAuth Server（`apps/teambition-oauth-server/`）

**职责**：纯无状态的 token 兑换器。持 `APP_SECRET`，提供两个能力：登录时换 token、过期时刷新 token。不持久化、不缓存、不代理 API 调用。

**目录结构**（参考 webhook 的 Fastify 模式）：
```
apps/teambition-oauth-server/
├── src/
│   ├── server.ts        # Fastify 入口,注册 2 个路由
│   ├── config.ts        # 读环境变量(APP_ID/APP_SECRET/PORT)
│   ├── oauth.ts         # code→token 换取 + refreshToken 刷新
│   └── routes/
│       ├── exchange.ts  # POST /auth/exchange
│       └── refresh.ts   # POST /auth/refresh
├── test/
│   ├── oauth.test.ts    # 纯函数测试(SSO URL 拼接、token 解析)
│   └── server.test.ts   # 路由测试(注入 mock oauth 模块)
├── Dockerfile
├── docker-compose.yml
├── package.json
└── README.md
```

**端点**（2 个，纯 token 兑换）：

| 方法/路径 | 入参 | 出参 | 说明 |
|-----------|------|------|------|
| `POST /auth/exchange` | body: `{code}` | `{accessToken, refreshToken, userId, expiresIn}` | 用 `APP_SECRET` 换 appToken → 用 code 换 userAccessToken → 返回 |
| `POST /auth/refresh` | body: `{refreshToken}` | `{accessToken, expiresIn}` | 用 `APP_SECRET` 换 appToken → 用 refreshToken 换新 accessToken → 返回 |
| `GET /healthz` | - | `{status:"ok"}` | 健康检查（Docker/K8s 探针） |

> **为什么只有 2 个端点**：SSO URL 不需要服务端拼接——`app_id` 不是机密，CLI 本地直接拼 SSO URL（`redirect_uri` 指向自己起的临时本地 server）。`APP_SECRET` 只在换 token / 刷新时用到，这两个动作必须经服务端。服务端不参与 SSO URL 生成、不收 callback、不存状态。

**`oauth.ts` 核心纯函数**：
- `exchangeUserToken(appToken, code): Promise<UserTokenResult>` — POST `/oauth/userAccessToken` (grantType=authorization_code)
- `refreshUserToken(appToken, refreshToken): Promise<RefreshResult>` — POST `/oauth/userAccessToken` (grantType=refresh_token)
- `getAppToken(): Promise<{appToken, expire}>` — **独立实现**（OAuth Server 自包含，不依赖 `@yq-workflow/teambition` 业务包，避免 server 引入业务逻辑耦合）

**环境变量**：
```env
TB_APP_ID=...
TB_APP_SECRET=...
TB_API_BASE=https://open.teambition.com/api   # 可选,默认值
PORT=3001
```

**Docker 部署**（参考 webhook）：esbuild 单文件 bundle → `dist/server.bundle.js` → Dockerfile COPY → CMD。

### 3.3 CLI 改造

#### `packages/teambition`（核心改造点）

**`config.ts`**：凭证来源改为 `~/.yq-workflow/user-token.json`
```ts
interface UserToken {
  brokerUrl: string         // OAuth Server 地址(如 http://10.0.0.5:3001)
  accessToken: string       // TB userAccessToken
  refreshToken: string      // TB refreshToken(永久有效)
  userId: string            // 登录用户 ID(取代 OPERATOR_ID)
  expireAt: number          // accessToken 过期时间(ms timestamp)
}
```

保留 `secrets.json` 的 gitlab 段读取（GitLab token 仍直接配置）；**废弃 teambition 段**（CLI 不再读 APP_SECRET/OPERATOR_ID）。

**`token.ts`**：`getToken()` 改为
- 未过期 → 直接返回 `userToken.accessToken`
- 过期 → POST `brokerUrl/auth/refresh` {refreshToken} → 更新本地 `user-token.json` 的 accessToken/expireAt → 返回新 accessToken
- 失败（refreshToken 失效）→ 抛错，提示用户重新 `devFlow login`

**`request.ts`**：
- `Authorization: Bearer <userAccessToken>`（原 appToken）
- `X-Tenant-Id` / `X-Tenant-Type`：取消（userAccessToken 自带租户上下文）；如某些接口需要则从 userToken.userId 取
- `x-operator-id`：用 `userToken.userId`（原 OPERATOR_ID 废弃）

**`getAppToken.ts`**：在 teambition 包内**保留不动**（webhook 仍走旧 appToken 路径，依赖此模块）；CLI 侧不再调用此模块（CLI 改走 userAccessToken + broker refresh）。

#### `apps/yunqudev`

**新增 `devFlow login` 子命令**（scripts/login.ts）：
1. 起本地临时 HTTP server（127.0.0.1:随机端口），注册 `/callback` 路由
2. 本地拼 SSO URL（`APP_ID` 写 CLI，`redirect_uri=http://127.0.0.1:<端口>/callback`，`state=随机`）
3. spawn `open <ssoUrl>`（macOS；Linux 用 `xdg-open`，Windows 用 `start`）
4. 等本地 server 收到 `/callback?code=X` → 关闭 server
5. POST `brokerUrl/auth/exchange` {code} → 拿 token
6. 写 `~/.yq-workflow/user-token.json`
7. 输出「登录成功，userId=...」

> `APP_ID` 不是机密（SSO URL 里明文传），可放 CLI 侧（写死在 login.ts 或从 user-token.json/broker 配置读）。`APP_SECRET` 才是机密，只在 OAuth Server。

**plugin.ts 新增 `yunqudev_login` tool**：内部 spawn `node devFlow.js login`，阻塞等待其完成（login 命令内部完成全部流程），返回结果给 AI。AI 一次调用即可。

**`checkConfig.ts` / `devFlow fetch` 门禁**：缺 user-token.json 时，引导「请调 yunqudev_login 工具登录」（或 CLI 提示跑 `devFlow login`）。

### 3.4 凭证文件变化

| 旧 `~/.yq-workflow/secrets.json` | 新 `~/.yq-workflow/user-token.json` |
|---|---|
| `teambition.APP_ID` | ❌（废弃，CLI 不读）|
| `teambition.APP_SECRET` | ❌（废弃）|
| `teambition.ORG_ID` | ❌（废弃）|
| `teambition.OPERATOR_ID` | ❌（用 userId 替代）|
| `gitlab.TOKEN` | 保留在 secrets.json（不变）|
| `gitlab.API_BASE` | 保留在 secrets.json（不变）|
| - | `brokerUrl`（OAuth Server 地址）|
| - | `accessToken`（TB userAccessToken）|
| - | `refreshToken`（TB refreshToken）|
| - | `userId`（登录用户 ID）|
| - | `expireAt`（accessToken 过期 ms）|

两个文件并存：`secrets.json` 只剩 gitlab 段；`user-token.json` 含 TB 用户 token。

### 3.5 登录交互流（agent 驱动）

```
用户: "开始任务 LTNQ-19995"
  ↓
AI 调 yunqudev_fetch
  ↓ tool 检测无 user-token.json → 返回 code=10, stderr 提示"未登录,请先调 yunqudev_login"
AI 调 yunqudev_login
  ↓ tool spawn devFlow login
  ↓ devFlow login 起本地 server + 调 broker /auth/login + spawn open <ssoUrl>
  ↓ 浏览器弹出 TB 登录页
用户登录 + 同意
  ↓ TB 302 → CLI 本地 server /callback?code=X
  ↓ devFlow login POST broker /auth/exchange → 拿 token → 写 user-token.json
  ↓ yunqudev_login tool 返回: {ok:true, userId:"..."}
AI: "登录成功,继续任务" → 调 yunqudev_fetch → 正常流程
```

## 4. 安全考量

- `APP_SECRET` 只在 OAuth Server 环境变量（Docker env），不入代码、不入 git
- `user-token.json` 权限 600（只有用户自己可读）
- `state` 参数防 CSRF（登录流程）
- OAuth Server 内网部署，不暴露公网
- refresh 端点不限频（用户量小，内部使用；如需可加）

## 5. 测试策略

- **OAuth Server**：
  - `oauth.ts` 纯函数测试：SSO URL 拼接正确性、token 响应解析、错误处理
  - `server.ts` 路由测试：注入 mock oauth 模块，测各端点 happy path + 错误码（参考 webhook 的 test 模式）
- **CLI 改造**：
  - `token.ts` 刷新逻辑测试（mock broker /auth/refresh）
  - `config.ts` 读写 user-token.json 测试
- **端到端**：手动验证完整登录流（broker 部署 + CLI login + 调 API）

## 6. 部署与运维

- **OAuth Server**：Docker 部署到内网（与 webhook 同模式），环境变量注入 `TB_APP_ID`/`TB_APP_SECRET`
- **Teambition 应用配置**：在应用「安全域名」加入 `127.0.0.1`（一次性配置，让 CLI 本地 server 可作 redirect_uri）
- **用户**：首次使用时让 agent 调 `yunqudev_login` 完成登录；token 过期自动经 broker 刷新，无感
- **运维**：`APP_SECRET` 轮换只需改 OAuth Server 环境变量 + 重启，用户无感（refreshToken 不变）

## 7. 影响范围

### 新建
- `apps/teambition-oauth-server/`（整个包）

### 修改
- `packages/teambition/src/config.ts`：新增 user-token.json 读取（保留旧 secrets 读取供 webhook）
- `packages/teambition/src/token.ts`：改为 userAccessToken + broker refresh
- `packages/teambition/src/request.ts`：Bearer 改 userAccessToken，operatorId 改 userId
- `apps/yunqudev/src/scripts/login.ts`：新增（devFlow login 子命令）
- `apps/yunqudev/src/scripts/devFlow.ts`：加 `login` 分支
- `apps/yunqudev/opencode/plugin.ts`：加 `yunqudev_login` tool
- `apps/yunqudev/src/scripts/checkConfig.ts`：门禁改为检测 user-token.json
- `apps/yunqudev/skills/yunqudev/SKILL.md`：加「登录」章节

### 不变
- `apps/webhook/`（仍用旧 APP_SECRET，后续迁移）
- `packages/gitlab/`（无变化）
- GitLab 凭证配置（仍 secrets.json）

## 8. 未决/未来项

- **webhook 迁移**：webhook 服务后续也改用 OAuth Server（成为 broker 的一个"用户"），彻底废弃 secrets.json 的 teambition 段
- **token 主动吊销**：如需集中管控，OAuth Server 可加持久化层记录已发行 token，提供吊销接口
- **多 org 支持**：当前 userAccessToken 自带 org 上下文；如跨 org 场景需要，后续扩展
