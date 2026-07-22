# 钉钉 OAuth 集成设计

**日期**：2026-07-22
**状态**：已确认，待实施

## 背景

现有 `apps/teambition-oauth-server` 是无状态 OAuth broker，已支持 Teambition / GitLab / Figma 三家，模式统一：plugin 脚本本地起 HTTP server → 浏览器授权 → 收 code → 调 broker 换 token → 写入 `~/.yq-workflow/user-token.json`。

本次需求：新增钉钉 OAuth，拿到 userAccessToken，为后续「MR 可合并时给评审人发钉钉工作通知」铺路。钉钉应用类型为**企业内部应用**（默认钉钉应用，非 ISV 第三方）。

## 关键决策

| 决策 | 选择 | 理由 |
|---|---|---|
| OAuth 路线 | 业务 API 路线（userAccessToken） | 后续要代表用户调钉钉 OpenAPI（工作通知、通讯录） |
| SDK | 不用 `@alicloud/dingtalk` | 实测不支持树摇：只引 1 个模块 esbuild 打包后仍 9.1MB；裸 fetch 同功能 314 字节 |
| HTTP 客户端 | 裸 fetch（两端一致） | 与 GitLab/Figma 模式对齐，OAuth2 端点是标准 JSON |
| 凭证注入 | 环境变量（broker 侧） | appSecret 是机密，不下发用户 |
| refresh 能力 | 实现 refresh 端点 | 钉钉 userAccessToken 7 天过期，不 refresh 则每周扫码 |

## OAuth 流程

```
plugin 本地 server(17382)
   ↓ 拼 authorize URL（login.dingtalk.com/oauth2/auth）
   ↓ 浏览器打开，用户钉钉扫码授权
   ↓ 302 回调到 127.0.0.1:17382/callback?authCode=xxx
   ↓
plugin 拿 authCode → POST broker /auth/dingtalk/exchange
   ↓ broker 用 appKey+appSecret+authCode 调 api.dingtalk.com/v1.0/oauth2/userAccessToken
   ↓ 返回 { accessToken, refreshToken, expireIn }
   ↓
plugin 写入 user-token.json 的 dingtalk 段
```

钉钉新版 v1.0 OAuth2 与 GitLab/Figma 同构，区别仅在字段命名：

| 维度 | GitLab/Figma | 钉钉 |
|---|---|---|
| 授权码参数名 | `code` | `authCode`（回调 query 也是 `authCode`） |
| 凭证字段名 | `appId`/`appSecret` | `clientId`/`clientSecret`（对应 appKey/appSecret） |
| 过期字段名 | `expires_in` | `expireIn` |

> broker 对外统一字段为 `accessToken`/`refreshToken`/`expireIn`，隔离各平台命名差异。

## broker 端改动（apps/teambition-oauth-server）

### config.ts

新增 `dingtalk` 段：

```ts
dingtalk: {
  appKey: string    // DINGTALK_APP_KEY
  appSecret: string // DINGTALK_APP_SECRET
}
```

两者都填才启用钉钉 OAuth（与 GitLab/Figma "可选启用" 一致）。`api.dingtalk.com` 硬编码为常量。

### oauth.ts

新增两个裸 fetch 函数，与 `exchangeGitlabToken`/`refreshGitlabToken` 同构：

- `exchangeDingtalkToken(appKey, appSecret, authCode)` → `{ accessToken, refreshToken, expireIn }`
- `refreshDingtalkToken(appKey, appSecret, refreshToken)` → `{ accessToken, expireIn }`

两者都打 `POST https://api.dingtalk.com/v1.0/oauth2/userAccessToken`，`grantType` 不同（`authorization_code` vs `refresh_token`）。

### server.ts

新增两条路由 `/auth/dingtalk/exchange` + `/auth/dingtalk/refresh`：

- 入参校验（exchange 缺 authCode → 400，refresh 缺 refreshToken → 400）
- 检查 `config.dingtalk.appKey/appSecret` 是否配置（未配置 → 500）
- 调 deps 函数，异常 → 502

模板完全照抄 figma 那对。

### OauthDeps 接口

加 `exchangeDingtalkToken` / `refreshDingtalkToken` 两个成员，`defaultDeps` 对应赋值。

### README

端点表加两行，环境变量说明加 `DINGTALK_APP_KEY` / `DINGTALK_APP_SECRET`。

## broker 新增端点

| 方法 | 路径 | 入参 | 出参 |
|---|---|---|---|
| POST | `/auth/dingtalk/exchange` | `{ authCode, redirectUri }` | `{ accessToken, refreshToken, expireIn }` |
| POST | `/auth/dingtalk/refresh` | `{ refreshToken, redirectUri }` | `{ accessToken, expireIn }` |

## plugin 端改动（apps/yunqudev）

### 新文件 `src/scripts/login-dingtalk.ts`

复用 `login-gitlab.ts` 骨架，差异点：

| 配置项 | 值 |
|---|---|
| 端口 | `17382`（TB=17380, GitLab=8765, Figma=17381，顺序延续） |
| authorize URL | `https://login.dingtalk.com/oauth2/auth?client_id=...&redirect_uri=...&response_type=code&scope=openid&prompt=consent` |
| broker 端点 | `/auth/dingtalk/exchange` |
| 入参字段 | `{ authCode, redirectUri }`（回调收 `authCode`，非 `code`） |
| 出参 | `{ accessToken, refreshToken, expireIn }` |
| 写入段 | `existing.dingtalk = { accessToken, refreshToken, expireAt }` |

回调页 HTML 文案「钉钉登录成功，可关闭此页面」。

### esbuild 构建

yunqudev 的 build 脚本入口列表加 `login-dingtalk`（与 `login-gitlab` / `login-figma` 并列）。

### plugin.ts

注册 `yunqudev_login_dingtalk` 工具，描述「登录钉钉（OAuth）。检测到缺钉钉 token 时调用。会自动打开浏览器完成 OAuth，写入 user-token.json」。工具体和 `yunqudev_login_gitlab` / `yunqudev_login_figma` 同构，调 `login-dingtalk` 脚本。

### 不改动

`user-token.json` 读取端（`config.ts` / `token.ts`）暂不动——本次只打通登录拿 token，消费 token 的逻辑（发通知等）是后续独立任务。

## 测试

沿用现有模式（`node --test` + 注入 mock deps）。

### broker 测试

新增 `test/dingtalk-oauth.test.ts`：mock `exchangeDingtalkToken` / `refreshDingtalkToken`，断言：
- 入参校验（缺 authCode → 400）
- 未配置凭证 → 500
- 成功返回透传字段

复用 `server.test.ts` 的 `buildServer(config, mockDeps)` 注入模式。

### plugin 测试

login-dingtalk.ts 是纯 IO 脚本，和 login-gitlab.ts 一样无单元测试。依赖 broker 端测试覆盖核心逻辑。

## 环境变量与配置

### 新增环境变量（broker 侧）

| 环境变量 | 必填 | 说明 |
|---|---|---|
| `DINGTALK_APP_KEY` | 否（填了才启用） | 钉钉企业内部应用 Client ID（原 AppKey） |
| `DINGTALK_APP_SECRET` | 否 | 钉钉企业内部应用 Client Secret（原 AppSecret） |

### plugin 侧硬编码（非机密）

- `BROKER_URL = 'http://10.0.0.119:3001'`
- 端口 `17382`
- authorize 域名 `login.dingtalk.com`

### user-token.json 结构扩展

新增 `dingtalk` 段，不改现有字段：

```json
{
  "teambition": { "..." },
  "gitlab": { "..." },
  "figma": { "..." },
  "dingtalk": {
    "accessToken": "...",
    "refreshToken": "...",
    "expireAt": 1234567890000
  }
}
```

### 钉钉开发者后台需完成（运维侧）

1. 应用 → 安全信息 → 添加回调地址 `http://127.0.0.1:17382/callback`
2. 应用 → 权限管理 → 勾选 `Contact.User.Read`（查通讯录，为后续通知铺路）

## 不做（YAGNI）

- 不引入 `@alicloud/dingtalk` SDK（不支持树摇，体积代价过大）
- 不做钉钉→Teambition 账号映射（后续独立任务）
- 不做钉钉工作通知发送（后续独立任务，依赖本次拿到的 token）
- 不改 `user-token.json` 读取端（消费 token 是后续任务）
