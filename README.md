# yq-workflow

云渠(yunqu)研发流程工具集 monorepo。

由原 `yunqudev-plugin` 与 `yunqudev_webhook` 两个独立项目合并而来——两者曾各自维护一份几乎相同的 Teambition/GitLab Open API 客户端与凭证配置。本仓库抽出 `@yq-workflow/teambition` 与 `@yq-workflow/gitlab` 两个独立 API 包消除重复,全员 TypeScript,统一凭证管理。

## 结构

- `packages/teambition` — `@yq-workflow/teambition`:Teambition Open API 客户端(独立包)。
- `packages/gitlab` — `@yq-workflow/gitlab`:GitLab Open API 客户端(独立包,含合并成员持久缓存)。
- `apps/yunqudev` — `@yq-workflow/yunqudev`:opencode 研发 agent 插件(依赖 teambition + gitlab)。`src/` 为 TS 源,构建产物 `dist/` 不入库,通过 `pnpm publish:plugin` 发布到独立插件仓库 `yunqudev-plugin.git`。
- `apps/webhook` — `@yq-workflow/webhook`:GitLab MR 合并 → Teambition 状态联动 fastify 服务(仅依赖 teambition,不拖入 gitlab)。esbuild 单文件 bundle + Docker 部署。
- `apps/teambition-oauth-server` — `@yq-workflow/teambition-oauth-server`:Teambition + GitLab OAuth token 兑换/刷新服务(plugin 免登前置,持有 APP_SECRET 等机密)。

API 包独立设计:webhook 只用 teambition,不会引入 gitlab 依赖;plugin 两者都用。

## 凭证配置

凭证分两条路径(不同 app 用不同机制):

- **plugin(yunqudev)— OAuth 免登**:用户无需手写任何凭证文件。broker 地址与应用 ID 已硬编码进插件脚本。首次使用时调 `yunqudev_login` / `yunqudev_login_gitlab` 工具,自动打开浏览器完成 OAuth,写入 `~/.yq-workflow/user-token.json`(token 自动刷新)。
- **webhook / oauth-server — 手动配置**:用 `~/.yq-workflow/secrets.json`(开发机共享)或环境变量 `YQ_WORKFLOW_CONFIG=<路径>`(生产,兼容旧版 `GW_CONFIG`)。webhook 需要 `teambition.{APP_ID,APP_SECRET,ORG_ID,OPERATOR_ID}` + `gitlab.{TOKEN,API_BASE,webhookSecret}`;oauth-server 需要 `TB_APP_ID/TB_APP_SECRET/GITLAB_APP_ID/GITLAB_APP_SECRET` 等环境变量(详见各 app README)。

## 常用命令

```bash
pnpm install          # 装依赖
pnpm typecheck        # 全员 tsc --noEmit
pnpm build            # 构建 plugin + webhook 产物
pnpm test             # 全部测试
```

各 app:

- yunqudev:`pnpm --filter @yq-workflow/yunqudev verify`(build + typecheck + test)
- webhook:`pnpm --filter @yq-workflow/webhook test` / `build`

## 构建说明

- **yunqudev 分发**:`apps/yunqudev/src/{scripts,utils}/*.ts` + `opencode/plugin.ts` 经多入口 esbuild 打包到 `dist/opencode/`(内联 `@yq-workflow/teambition`、`@yq-workflow/gitlab` 与 turndown/linkedom)。`dist/` 不入库,通过 `pnpm publish:plugin` 推到独立插件仓库 `yunqudev-plugin.git`(用户安装源)。改 `src/` 后跑 `pnpm build` 重新生成。
- **webhook 部署**:`pnpm --filter @yq-workflow/webhook docker` 产出 Docker 镜像(`node:24-alpine` 基础镜像,内含 `server.bundle.js` + `cli.bundle.js`),`bash deploy/deploy.sh <server>` 一键上传部署。

## 旧项目

原 `yunqudev-plugin` / `yunqudev_webhook` 已迁入本 monorepo,可在确认无引用后归档(archive)。git history 不迁(全新开始)。

## 端到端验证

- **yunqudev**:`pnpm --filter @yq-workflow/yunqudev verify` + 在 opencode 装 yunqudev-plugin 跑「开始任务 <tb-id>」全流程。
- **webhook**:`pnpm --filter @yq-workflow/webhook test` + Docker 起服务 `curl /healthz` + 模拟 GitLab merge event。
