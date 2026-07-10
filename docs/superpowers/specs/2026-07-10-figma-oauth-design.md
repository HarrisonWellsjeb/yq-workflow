# Figma OAuth 认证改造设计

- **日期**：2026-07-10
- **状态**：已认可，待写实现计划
- **范围**：将 `@yq-workflow/figma` 的认证方式从 personal access token（`X-Figma-Token`）切换为 OAuth2（`Authorization: Bearer`），复用现有 oauth-server broker 架构

## 背景与动机

当前 figma 包用 personal access token 认证（`X-Figma-Token` header），token 手动生成、手动填入 `user-token.json`。改为 OAuth2 后：
- 用户说「登录 Figma」→ 自动打开浏览器授权 → token 自动写入 + 自动刷新
- client secret 只存在 oauth-server，用户机器永不接触
- 和 teambition/gitlab 的 OAuth 免登体验一致

## 关键约束与决策

### 1. 完全切换到 OAuth Bearer

移除 `X-Figma-Token` 认证路径，`request.ts` 改为 `Authorization: Bearer`。不保留双模式。

### 2. 复用 oauth-server broker 架构

和 GitLab OAuth 路径完全同构：
- **oauth-server** 持有 `FIGMA_APP_SECRET`（环境变量）
- **CLI** 起 localhost server 收 code → 调 broker 换/刷 token
- **figma 包 config.ts** 读 `user-token.json` 的 figma 段，过期时调 broker 刷新

### 3. client_id 写死在 CLI 脚本（非机密）

和 teambition 的 `APP_ID` 同理。client_secret **只在 oauth-server 环境变量**。

### 4. 端口分配

| 登录服务 | 端口 |
|---|---|
| Teambition | 17380 |
| **Figma** | **17381** |
| GitLab | 8765 |

## Figma OAuth2 端点

| 用途 | 方法/路径 | 参数 |
|---|---|---|
| 授权 | `GET https://www.figma.com/oauth` | `client_id`, `redirect_uri`, `scope`, `state`, `response_type=code` |
| 换 token | `POST https://www.figma.com/api/oauth/token` | `client_id`, `client_secret`, `redirect_uri`, `code`, `grant_type=authorization_code` |
| 刷新 token | `POST https://www.figma.com/api/oauth/token` | `client_id`, `client_secret`, `refresh_token`, `grant_type=refresh_token` |

**响应**（换 token）：
```json
{
  "access_token": "...",
  "refresh_token": "...",
  "expires_in": 86400,
  "token_type": "Bearer"
}
```

**scope**：`file_content:read`（读取设计稿文件内容，本场景只需此权限）

**API 认证**：OAuth token 用 `Authorization: Bearer <access_token>`（**注意：与 personal token 的 `X-Figma-Token` 不同**）

## 实现分解

### 1. oauth-server — 加 Figma 支持

**config.ts**：
```ts
// ServerConfig 加 figma 段
figma: {
  appId: string
  appSecret: string
}
// loadConfig 读 FIGMA_APP_ID / FIGMA_APP_SECRET
```

**server.ts**：加两个函数 + 两个端点（复刻 GitLab 的 `exchangeGitlabToken` / `refreshGitlabToken`）：

- `exchangeFigmaToken(appId, appSecret, code, redirectUri)` → `{ accessToken, refreshToken, expiresIn }`
- `refreshFigmaToken(appId, appSecret, refreshToken, redirectUri)` → `{ accessToken, expiresIn }`
- `POST /auth/figma/exchange` — body: `{ code, redirectUri }` → `{ accessToken, refreshToken, expiresIn }`
- `POST /auth/figma/refresh` — body: `{ refreshToken, redirectUri }` → `{ accessToken, expiresIn }`

### 2. packages/figma — 认证重写

**config.ts 重写**（复刻 `gitlab/config.ts`）：
- `getFigmaConfig(): Promise<{ TOKEN: string }>` — 读 user-token.json 的 figma 段（accessToken/refreshToken/expireAt），过期时调 broker 刷新并更新本地文件
- `FIGMA_TOKEN` env 仍保留（CI/生产覆盖，不走 broker 刷新）
- 移除 `getFigmaToken()`（旧 personal token 路径）
- 保留 `resetSecretsCache()`

**request.ts 重写**：
- `const { TOKEN } = await getFigmaConfig()` → `reqHeaders.Authorization = 'Bearer ' + TOKEN`
- 移除 `X-Figma-Token` header

**config.test.ts + request.test.ts 更新**：
- config 测试适配异步 `getFigmaConfig` + refresh 逻辑
- request 测试改断言 `Authorization: Bearer`（不再是 `X-Figma-Token`）

### 3. yunqudev CLI — login-figma.ts + plugin 工具

**login-figma.ts**（复刻 `login-gitlab.ts`）：
- 固定端口 **17381**
- 拼 Figma OAuth URL（client_id 写死，scope=`file_content:read`）
- 收 code → 调 broker `/auth/figma/exchange` → 写 `user-token.json` 的 figma 段

**plugin.ts**：
- 新增 `yunqudev_login_figma` 工具

**devFlow.ts**：
- 加 `login-figma` 子命令

**SKILL.md**：
- 登录章节加 Figma 登录说明

## user-token.json figma 段结构

```json
{
  "teambition": { ... },
  "gitlab": { ... },
  "figma": {
    "accessToken": "...",
    "refreshToken": "...",
    "expireAt": 1234567890000
  }
}
```

与 gitlab 段结构完全一致（accessToken/refreshToken/expireAt），刷新逻辑也一致。

## 与 GitLab OAuth 路径的对比

| 维度 | GitLab | Figma |
|---|---|---|
| 授权端点 | `GET /oauth/authorize` | `GET /oauth` |
| Token 端点 | `POST /oauth/token` | `POST /api/oauth/token` |
| 刷新 | 同 token 端点 | 同 token 端点 |
| API 认证 | `Authorization: Bearer` | `Authorization: Bearer` |
| broker 端点前缀 | `/auth/gitlab/*` | `/auth/figma/*` |
| CLI 端口 | 8765 | 17381 |
| config.ts 结构 | getGitlabConfig | getFigmaConfig（同构） |

## 非目标（YAGNI）

- **不**保留 personal access token 路径（完全切换）
- **不**改 figma-docs-to-md 脚本（与认证无关）
- **不**改 fetchFigmaDocs 逻辑（只改底层认证）
- **不**改 fetch 流程的 figma 文档拉取逻辑（上层不变，底层认证透明切换）
