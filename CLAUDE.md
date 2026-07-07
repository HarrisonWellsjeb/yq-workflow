# yq-workflow 开发约定

## Monorepo 结构

```
packages/
├── teambition/   # Teambition 开放 API 封装(TS)
└── gitlab/       # GitLab API 封装(TS)
apps/
├── yunqudev/      # opencode 插件(源码 src/ → 产物 dist/)
└── webhook/      # GitLab webhook 服务(源码 src/ → 产物 dist/)
```

## 构建产物规则

- **yunqudev `dist/` 入库**：零安装分发，用户 clone 即用。改 `src/` 后必须 `pnpm build` 重新生成并提交 `dist/`。
- **webhook `dist/` 不入库**：部署时构建，gitignore 已忽略。
- **禁止手改 `dist/`**：完全由 `pnpm build` 生成，`pnpm verify` 会校验一致性。

## 开发流程

1. 改源码（`src/**/*.ts`）
2. `pnpm build` — esbuild 打包到 `dist/`
3. `pnpm typecheck` — tsc 类型检查
4. `pnpm test` — node:test 单元测试
5. `pnpm verify` — 发版前必跑：build + git diff 校验产物未过期 + typecheck + test
6. 一起提交源码与 `dist/`

## 代码规范

- 全 TypeScript，无 `.js`/`.mjs` 源码文件
- 函数头部使用 JSDoc 注释
- ESM (`"type": "module"`)，构建产物为 `.js`（靠 `package.json` 的 `type` 字段识别）
