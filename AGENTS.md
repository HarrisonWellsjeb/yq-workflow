# yq-workflow — AGENTS.md

请始终用中文回答。

## Monorepo 结构

- **pnpm workspace**（`pnpm@9.7.0`），Node ≥20，全包 ESM（`"type": "module"`）
- `packages/teambition`、`packages/gitlab` — API 客户端库，无构建步骤（被 esbuild 直接引用源码）
- `apps/yunqudev` — opencode 插件（plugin.ts + skill + scripts），`apps/webhook` — Fastify webhook 服务

## 关键命令

| 命令             | 含义                                                                   |
| ---------------- | ---------------------------------------------------------------------- |
| `pnpm build`     | 构建 yunqudev + webhook（esbuild 打包）                                |
| `pnpm typecheck` | `pnpm -r exec tsc --noEmit`（全包检查）                                |
| `pnpm test`      | `pnpm -r test`（全包测试）                                             |
| `pnpm lint`      | ESLint 扁平配置（`eslint.config.js`），忽略 `dist/`                    |
| `pnpm format`    | Prettier（singleQuote, noSemi, printWidth 100）                        |
| `pnpm verify`    | 构建 + git 差异校验 + 类型检查 + 测试 + lint + 格式化 — 发版前必须执行 |

各包测试命令（作用域不同）：

- **yunqudev**：`pnpm --filter @yq-workflow/yunqudev test` — 运行 `src/utils/*.test.ts`
- **webhook**：`pnpm --filter @yq-workflow/webhook test` — 运行 `test/*.test.ts`

## 构建注意事项

- **yunqudev `dist/` 不入库**：npm 发布分发，gitignore 已忽略。改 `src/` 后 `pnpm build` 重新生成，`pnpm publish` 发版（`prepublishOnly` 自动 build）。
- **禁止手改 `dist/`** — 始终使用 `pnpm build`。
- yunqudev 构建：esbuild 多入口从 `src/scripts/` 打包到 `dist/opencode/scripts/`（内联 `@yq-workflow` 包与 turndown/linkedom，`rtfToMarkdown.ts` 单独打包）；`--target opencode`（默认）额外打包 `opencode/plugin.ts` → `dist/opencode/plugin.js`，并拷贝 `assets/`、`skills/` 到 `dist/opencode/`。
- Webhook 构建：esbuild 单文件打包 `dist/server.bundle.js`，带 `createRequire` banner（解决 fastify CJS 传递依赖）。
- 完整插件健康检查：`pnpm --filter @yq-workflow/yunqudev verify`（构建 + git diff 检查产物是否过期 + 类型检查 + 测试）。

## 凭证配置

- **开发机**：全局 `~/.yq-workflow/secrets.json` — 所有包共享。格式：
  ```json
  {
    "teambition": { "APP_ID": "", "APP_SECRET": "", "ORG_ID": "", "OPERATOR_ID": "" },
    "gitlab": { "TOKEN": "", "API_BASE": "http://10.0.0.110/api/v4" }
  }
  ```
- **生产环境**：环境变量 `YQ_WORKFLOW_CONFIG=<路径>`（也兼容旧版 `GW_CONFIG`）。
- **加载顺序**：环境变量 → `~/.yq-workflow/secrets.json`。
- **本地覆盖**（已 gitignore）：`**/secrets.local.json`、`**/config.local.json`。

## 代码规范

- 所有源码为 `.ts`（无 `.js`/`.mjs` 源码文件）。函数签名需写 JSDoc。
- ESLint + Prettier 必须在提交前通过 — 执行 `pnpm verify` 统一检查。
- packages 无运行时依赖；所有依赖（`turndown`、`linkedom`、`fastify`）仅在打包它们的 apps 中。
- 无 CI、无 GitHub Actions、无 pre-commit hooks。
