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

- **yunqudev 与 webhook 的 `dist/` 均不入库**（已 gitignore）。yunqudev 产物通过 `pnpm publish:plugin` 发布到独立插件仓库 `yunqudev-plugin.git`（用户安装源），源码仓库只保留 `.ts` 源码。
- **禁止手改 `dist/`**：完全由 `pnpm build` 生成。

## 开发流程

1. 改源码（`src/**/*.ts`）
2. `pnpm build` — esbuild 打包到 `dist/`
3. `pnpm typecheck` — tsc 类型检查
4. `pnpm test` — node:test 单元测试
5. `pnpm verify` — 发版前必跑：build + typecheck + test
6. 发布到用户：`pnpm publish:plugin`（根目录）— 先 build，再把 `dist/opencode/` 推到 `yunqudev-plugin.git` 并打版本 tag

## 代码规范

- 全 TypeScript，无 `.js`/`.mjs` 源码文件
- 函数头部使用 JSDoc 注释
- ESM (`"type": "module"`)，构建产物为 `.js`（靠 `package.json` 的 `type` 字段识别）
