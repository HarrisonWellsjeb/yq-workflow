# yq-workflow

云渠(yunqu)研发流程工具集 monorepo。

由原 `yunqudev-plugin` 与 `yunqudev_webhook` 两个独立项目合并而来——两者曾各自维护一份几乎相同的 Teambition/GitLab Open API 客户端与凭证配置。本仓库抽出 `@yq-workflow/teambition` 与 `@yq-workflow/gitlab` 两个独立 API 包消除重复,全员 TypeScript,统一凭证管理。

## 结构

- `packages/teambition` — `@yq-workflow/teambition`:Teambition Open API 客户端(独立包)。
- `packages/gitlab` — `@yq-workflow/gitlab`:GitLab Open API 客户端(独立包,含合并成员持久缓存)。
- `apps/plugin` — `@yq-workflow/plugin`:Claude Code 研发 agent 插件(依赖 teambition + gitlab)。`src/` 为 TS 源,构建产物落回 `scripts/hooks/utils` 原目录名(提交进 git,clone 即用、零 install)。
- `apps/webhook` — `@yq-workflow/webhook`:GitLab MR 合并 → Teambition 状态联动 fastify 服务(仅依赖 teambition,不拖入 gitlab)。esbuild 单文件 bundle + Docker 部署。

API 包独立设计:webhook 只用 teambition,不会引入 gitlab 依赖;plugin 两者都用。两包各自内联 secrets 读取(提取自己段),互不依赖。

## 凭证配置(统一管理)

**开发机**:全局一份 `~/.yq-workflow/secrets.json`,所有包共享,clone 即用:

```json
{
  "teambition": { "APP_ID": "", "APP_SECRET": "", "ORG_ID": "", "OPERATOR_ID": "" },
  "gitlab": { "TOKEN": "", "API_BASE": "http://10.0.0.110/api/v4" }
}
```

webhook 额外需要 `gitlab.webhookSecret`(放同份文件 gitlab 段,或 webhook 自己的 `config.local.json`)。

**服务器生产**:用环境变量 `YQ_WORKFLOW_CONFIG=<path>` 指向独立凭证文件(与开发隔离;兼容旧 `GW_CONFIG`)。

加载优先级:`YQ_WORKFLOW_CONFIG`/`GW_CONFIG` → `~/.yq-workflow/secrets.json`。

## 常用命令

```bash
pnpm install          # 装依赖
pnpm typecheck        # 全员 tsc --noEmit
pnpm build            # 构建 plugin + webhook 产物
pnpm test             # 全部测试
```

各 app:

- plugin:`pnpm --filter @yq-workflow/plugin verify`(build + 产物 git diff 未过期 + typecheck + test)
- webhook:`pnpm --filter @yq-workflow/webhook test` / `build`

## 构建说明

- **plugin 零 install**:`apps/plugin/src/{scripts,hooks,utils}/*.ts` 经多入口 esbuild 打成 `scripts/hooks/utils/*.mjs`(产物提交进 git,内联 `@yq-workflow/teambition`、`@yq-workflow/gitlab` 与 turndown/linkedom)。业务用户 clone 后无需 `pnpm install`。改 `src/` 后跑 `pnpm --filter @yq-workflow/plugin build` 重新生成并提交产物。
- **路径推导**:产物落回原目录名,故所有 `join(__dirname, '..')` 路径推导、`hooks.json`、`SKILL.md`、`allow-plugin-internals` 的 `SCRIPTS_DIR` **零改动**。
- **webhook 部署**:`pnpm --filter @yq-workflow/webhook docker` 产出 Docker 镜像(`node:24-alpine` 基础镜像,内含 `server.bundle.js` + `cli.bundle.js`),`bash deploy/deploy.sh <server>` 一键上传部署。

## 旧项目

原 `yunqudev-plugin` / `yunqudev_webhook` 已迁入本 monorepo,可在确认无引用后归档(archive)。git history 不迁(全新开始)。

## 端到端验证

- **plugin**:`pnpm --filter @yq-workflow/plugin verify` + 在 Claude Code 装该 plugin 跑 `/start <tb-id>` 全流程。
- **webhook**:`pnpm --filter @yq-workflow/webhook test` + Docker 起服务 `curl /healthz` + 模拟 GitLab merge event。
