# 钉钉文档导出设计

**日期**：2026-07-22
**状态**：已确认，待实施

## 背景

钉钉 OAuth 已打通（`apps/teambition-oauth-server` broker + `apps/yunqudev` plugin login）。本设计新增 **`packages/dingtalk`** 包，提供：

1. 用户 token 自动续期（对齐 figma config.ts）
2. 企业 token 获取与缓存（调 broker，不接触 appSecret）
3. 钉钉文档导出为 Markdown（三步异步导出流程）

所有接口已在前期手动验证通过。

## 关键决策

| 决策 | 选择 | 理由 |
|---|---|---|
| 企业 token 维护 | 放 broker | appKey/appSecret 是机密，不下发用户；broker 新增 `/auth/dingtalk/corpToken` 端点 |
| 企业 token 缓存 | plugin 侧内存缓存 | broker 每次调用独立返回（同 `/auth/appToken`），plugin 缓存 2 小时，过期自动重取 |
| 文档导出接口 | 异步三步（submit → query → download） | 钉钉 SDK `doc_2_0` 模块验证过的路径；同步接口需 `Document.Document.Read`（无法开通） |
| 导出鉴权 | 企业 access_token + operatorId（unionId） | userAccessToken 在导出接口上报缺 `Storage.File.Read`，企业 token + operatorId 绕过此限制 |
| 权限 | `Storage.File.Read`（已开通） | 不需要 `Document.Document.Read` |

## 文档导出流程

```
exportDocToMarkdown(dentryUuid)
   │
   ├─ 1. 取 unionId：从 user-token.json 的 dingtalk 段（OAuth 登录时写入）
   │
   ├─ 2. 取企业 token：调 broker GET /auth/dingtalk/corpToken
   │     （config.ts 内存缓存，过期前 60s 自动重取）
   │
   ├─ 3. 提交导出：POST /v2.0/doc/me/export/submit
   │     body: { dentryUuid, targetFormat:"markdown", operatorId:unionId }
   │     header: x-acs-dingtalk-access-token: <企业token>
   │     → 返回 { taskId }
   │
   ├─ 4. 轮询结果：GET /v2.0/doc/me/export/task/query?taskId=xxx&operatorId=xxx
   │     轮询间隔 1s，最多 10 次
   │     → 返回 { status:"success", downloadUrl }
   │
   └─ 5. 下载文件：GET downloadUrl（OSS 临时链接，无需鉴权）
         → 返回 Markdown 字符串
```

## broker 改动（apps/teambition-oauth-server）

### oauth.ts 新增

```ts
getCorpAccessToken(appKey, appSecret) → { accessToken, expireIn }
```

裸 fetch 调 `GET https://oapi.dingtalk.com/gettoken?appkey=xxx&appsecret=xxx`，解析 `{ access_token, expires_in }`。

### server.ts 新增路由

```
GET /auth/dingtalk/corpToken → { accessToken, expireIn }
```

用 config.dingtalk.appKey/appSecret 调 getCorpAccessToken，返回给 plugin。

## packages/dingtalk 结构

### config.ts

**用户 token 续期**（抄 figma config.ts）：
- 读 `user-token.json` 的 `dingtalk.{accessToken, refreshToken, expireAt}`
- 过期前 60s + 有 refreshToken + 有 brokerUrl → POST broker `/auth/dingtalk/refresh` → 写回本地
- `getDingtalkUserToken()` → `{ accessToken, unionId }`（unionId 从 user-token.json 读取，OAuth 登录时调 `/v1.0/contact/users/me` 写入）

> 注意：当前 login-dingtalk.ts 不写 unionId。需要改造 login-dingtalk.ts，在拿到 accessToken 后调 `/v1.0/contact/users/me` 获取 unionId 并写入。

**企业 token 缓存**：
- `getCorpAccessToken()` → 内存缓存，过期前 60s 调 broker `GET /auth/dingtalk/corpToken` 重取
- 返回 `{ accessToken }`

### exportDoc.ts

```ts
exportDocToMarkdown(dentryUuid: string) → Promise<string>
```

高层函数，内部自动：取 unionId + 取企业 token + 三步导出 + 下载，返回 Markdown 字符串。

拆分为可测试的子函数：
- `submitExport(dentryUuid, corpToken, unionId)` → `{ taskId }`
- `queryExportTask(taskId, corpToken, unionId)` → `{ status, downloadUrl }`
- `downloadDoc(downloadUrl)` → `string`

### index.ts

导出 `exportDocToMarkdown`、`getDingtalkUserToken`、`getCorpAccessToken`。

### package.json / tsconfig.json

对齐 `packages/figma` 结构。

## login-dingtalk.ts 改造

当前 login-dingtalk.ts 只写 `{ accessToken, refreshToken, expireAt }`。改造为：拿到 accessToken 后，调 `GET https://api.dingtalk.com/v1.0/contact/users/me`（需要 `Contact.User.Read` 权限，已开通）获取 `{ unionId, nick, email }`，一并写入 dingtalk 段：

```json
{
  "dingtalk": {
    "accessToken": "...",
    "refreshToken": "...",
    "expireAt": 123,
    "unionId": "ONZyjlRLz02...",
    "nick": "鲍杰"
  }
}
```

## CLI

### apps/yunqudev/src/scripts/dingtalkDoc.ts

```
node dingtalkDoc.js <url或nodeId>
```

- 从 URL 解析 nodeId（`alidocs.dingtalk.com/i/nodes/{nodeId}`）
- 调 `exportDocToMarkdown(nodeId)`
- 输出 Markdown 到 stdout

### devFlow 分发 + plugin 工具

devFlow.ts 加 `dingtalk-doc` 子命令；plugin.ts 注册 `yunqudev_dingtalk_doc` 工具。

## 测试

### packages/dingtalk 测试

- `config.test.ts`：mock fetch，测用户 token 续期 + 企业 token 缓存
- `exportDoc.test.ts`：mock fetch，测三步导出流程（submit → query → download）

### broker 测试

- `oauth.test.ts`：加 `getCorpAccessToken` 测试
- `server.test.ts`：加 `/auth/dingtalk/corpToken` 端点测试

## 不做（YAGNI）

- 不做钉钉工作通知发送（后续独立任务）
- 不做钉钉→Teambition 账号映射（后续独立任务）
- 不做文档块元素查询（blocks API 内容不全，导出接口更完整）
- 不做企业 token 的 broker 侧缓存（plugin 侧缓存足够）
