# Figma OpenAPI 客户端包设计

- **日期**：2026-07-09
- **状态**：已认可，待写实现计划
- **范围**：新建 `packages/figma`（`@yq-workflow/figma`），Figma REST API 的薄封装客户端

## 背景与动机

需要接入 Figma 能力。由于业务约束，**无法使用 OAuth 认证，只能用 personal access token**。Figma 官方提供了 [`@figma/rest-api-spec`](https://www.npmjs.com/package/@figma/rest-api-spec) 包，但**只含 OpenAPI spec + TypeScript 类型，不含 HTTP 客户端**。

本包补齐这一缺口：基于官方类型，提供一个适配 yq-workflow 凭证体系、注入 access token 的轻量 HTTP 客户端，与现有 `@yq-workflow/teambition`、`@yq-workflow/gitlab` 风格一致。

## 关键约束与决策

### 1. Token 必须落在 `user-token.json`

- **插件跑在用户机器，用户机器上只有 `~/.yq-workflow/user-token.json`，没有 `secrets.json`**（后者是服务端机密文件，不分发给终端用户）。
- 因此凡是插件要读的凭证，不管自动写入还是手动填写，都必须落在 `user-token.json`。
- Figma 的 personal access token 是手动生成、长期有效、不刷新的，但归属仍由 `user-token.json` 的 `figma` 段承载。

### 2. 复用 `@figma/rest-api-spec` 类型，不自造 OpenAPI

直接 `dependencies` 引入 `@figma/rest-api-spec`，re-export 其常用类型。不自建 Figma 的 OpenAPI 描述，避免重复维护官方已在演进的类型定义。

### 3. 封装粒度：薄封装（方案 A）

只交付一个 `request<T>(path, opts)`，内部注入认证 + 错误处理。不为每个端点写具名函数（端点上百个，全封不现实；选 subset 又要长期维护对应关系）。后续若某几个端点用得频繁，可像 gitlab 包的 `getMergeRequest` 那样**渐进叠加具名函数**在 `request` 之上。

否决的备选方案：
- **按端点全量封装（B）**：过度工程化，维护成本高。
- **基于 openapi.yaml 自动生成客户端（C）**：引入重型 codegen 工具链，生成代码体积大、不可读，与 monorepo "无构建、手写薄封装" 风格冲突，esbuild 打包成本上升。

## 包结构

```
packages/figma/
├── package.json      # @yq-workflow/figma, private, ESM, exports: { ".": "./src/index.ts" },
│                     #   dependencies: { "@figma/rest-api-spec": "^0.41.0" }
│                     #   scripts.test: "node --import tsx --test src/*.test.ts"
├── tsconfig.json     # extends ../../tsconfig.base.json, rootDir: src
└── src/
    ├── index.ts      # 桶导出
    ├── config.ts     # 读凭证（env > user-token.json），缓存
    ├── request.ts    # request<T>(path, opts) 注入 X-Figma-Token + query 序列化 + FigmaApiError
    ├── types.ts      # re-export @figma/rest-api-spec 常用类型 + 自定义 RequestOptions/FigmaApiError
    ├── config.test.ts
    └── request.test.ts
```

与 `teambition`/`gitlab` 包基本同构：private、ESM、无构建步骤（被 apps 的 esbuild 直接引用 src 源码）。**差异**：figma 包自带 test script（teambition/gitlab 包无测试，现有测试都在 apps 里）；figma 包有运行时 dependency `@figma/rest-api-spec`（teambition/gitlab 包无运行时依赖）。

## 对外接口（v0.1）

```ts
// 核心
export { request, type RequestOptions } from './request'
export { getFigmaToken, resetSecretsCache } from './config'

// 类型 re-export（调用方只依赖 @yq-workflow/figma 一个包即可拿到官方类型）
export type {
  GetFileResponse,
  GetFileNodesResponse,
  GetCommentsResponse,
  PostCommentsRequestBody,
  PostCommentsResponse,
  GetImagesResponse,
  GetVariablesResponse,
} from '@figma/rest-api-spec'

// 错误类型
export { FigmaApiError } from './request'
```

## 认证与凭证读取（`config.ts`）

**读取优先级**：
1. 环境变量 `FIGMA_TOKEN`（生产/CI 便捷覆盖）
2. `~/.yq-workflow/user-token.json` 的 `figma.token` 段（插件用户主路径）

**与现有包的差异**：
- **不读 `secrets.json`**：按约束，插件用户机器上没有该文件。（teambition/webhook 包读 secrets.json 是因为它们面向服务端。）
- **不做 token 刷新**：personal access token 长期有效，无 refresh 机制。（gitlab 包的 broker 刷新是 OAuth 路径专属，本包不适用。）

**缺失处理**：`getFigmaToken()` 读不到时抛错，错误信息引导用户：
1. 在 Figma → Settings → Personal access tokens 生成 token
2. 手填到 `~/.yq-workflow/user-token.json` 的 `figma` 段，或设 `FIGMA_TOKEN` 环境变量

后续可由 plugin 的 skill/工具在对话中引导用户填写（类似 `yunqudev_fetch` code=10 的模式）。

**`user-token.json` 新增段示例**：
```json
{
  "teambition": { "orgId": "...", "userId": "..." },
  "gitlab": { "accessToken": "...", "refreshToken": "...", "expireAt": 123 },
  "figma": { "token": "figd_xxxxxxxxxxxxx" }
}
```

读取实现内联在 `config.ts`（与 teambition/gitlab 包各自一份读 secrets 的风格一致——包间无共享、各自独立），缓存 + `resetSecretsCache()` 供测试隔离。

## request 封装（`request.ts`）

```ts
const API_BASE = 'https://api.figma.com/v1'

export interface RequestOptions {
  method?: string
  body?: unknown
  headers?: Record<string, string>
  query?: Record<string, string | number | boolean | undefined>
}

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

export const request = async <T = unknown>(
  path: string,
  opts: RequestOptions = {},
): Promise<T> => { /* ... */ }
```

**职责**：
- 注入 `X-Figma-Token: <token>` header（**注意：Figma REST API 用 `X-Figma-Token`，不是 `Authorization: Bearer`**）
- `query` 对象自动序列化成 `?a=b&c=d`，`undefined` 值跳过（比 gitlab 包手拼 string 更顺手——这是薄封装里唯一值得加的便利，因为 Figma 端点 query 参数普遍较多，如 `getFile` 的 `depth`/`ids`/`geometry`）
- `body` 存在则设 `Content-Type: application/json` 并 `JSON.stringify`
- `!res.ok` 抛 `FigmaApiError`，含 `status`/`statusText`/`path`/`responseBody`（便于上层区分 401 缺权限 vs 404 不存在 vs 429 限流）

**扩展点**：v0.1 只交付 `request`。后续高频端点可叠具名函数，例如：
```ts
export const getFile = async (fileKey: string, opts?: { ids?: string; depth?: number }) =>
  request<GetFileResponse>(`/files/${fileKey}`, { query: opts })
```

## 测试

测试运行器用 **Node 原生 test runner**（`node --import tsx --test`），与现有 `apps/yunqudev` 的 test script 一致；测试文件与源码同目录（`src/*.test.ts`）。figma 包**自带 test script**，是 monorepo 里第一个自带测试的 `packages/*`（teambition/gitlab 包无测试，现有测试都在 apps 里），但 test script 形态直接复用 yunqudev 的既有模式。

> 注：根 `pnpm test` = `pnpm -r test` 会跑所有有 test script 的包；teambition/gitlab 无该 script 会被 pnpm 自动跳过，figma 包加入后会自动纳入。

### `config.test.ts`
- 凭证读取优先级：`FIGMA_TOKEN` env > `user-token.json` 的 `figma.token`
- 两者都缺失时 `getFigmaToken()` 抛错，错误信息含引导文案
- `resetSecretsCache()` 在用例间隔离缓存（读临时 user-token.json fixture，测完还原）
- 不读 `secrets.json`（构造 fixture 验证）

### `request.test.ts`
- query 对象序列化：普通键值、`undefined` 跳过、number/boolean 转字符串
- `X-Figma-Token` header 正确注入
- `body` 存在时 `Content-Type: application/json` + 序列化
- `res.ok` 时返回 `res.json()`（成功路径）
- `!res.ok` 时抛 `FigmaApiError`，断言 `status`/`statusText`/`path`/`responseBody` 字段正确

测试用 **Node 原生 `node:test` 的 `mock.method()`** stub `globalThis.fetch`（**非 vitest**——本项目测试运行器统一用 Node 原生 test runner，不引入 vitest），不发真实网络请求。

## 类型检查与 lint

- `pnpm typecheck`（根 `pnpm -r exec tsc --noEmit`）自动覆盖新包，无需额外配置。
- `pnpm test`（根 `pnpm -r test`）：figma 包需在 `package.json` 加 `"scripts": { "test": "node --import tsx --test src/*.test.ts" }`（脚本形态复用 `apps/yunqudev` 的既有模式；`tsx` 已在根 devDependencies）。
- `pnpm lint`（根 ESLint 扁平配置）自动覆盖，无需额外配置。

## 非目标（YAGNI）

- **不**封装全部 Figma 端点（按需渐进叠加具名函数即可）
- **不**做 token 自动刷新（personal access token 长期有效）
- **不**读 `secrets.json`（插件用户机器无此文件）
- **不**自建 Figma OpenAPI 描述（直接复用官方 `@figma/rest-api-spec`）
- **不**引入 codegen 工具链
- **不**在本包范围内实现 plugin skill / 工具的 Figma 引导对话（后续独立任务）
