# yq-workflow

云渠(yunqu)研发流程工具集 monorepo。

由原 `yunqudev-plugin` 与 `yunqudev_webhook` 两个独立项目合并而来——两者曾各自维护一份几乎相同的 Teambition/GitLab Open API 客户端与凭证配置。本仓库抽出共享 API 包消除重复，全员 TypeScript，统一凭证管理，并逐步扩展到 Figma/钉钉文档导出、E2E 测试平台等研发提效场景。

## 结构

### packages（API 客户端库，无构建步骤，被 esbuild 直接引用源码）

- `packages/teambition` — `@yq-workflow/teambition`：Teambition Open API 客户端（任务/迭代/自定义字段/RTF 渲染/测试用例）。
- `packages/gitlab` — `@yq-workflow/gitlab`：GitLab Open API 客户端（MR/讨论/用户/合并成员，含持久缓存）。
- `packages/figma` — `@yq-workflow/figma`：Figma 节点树 → Markdown 文档提取（支持 EASY-DOCS 组件标注与文档容器 FRAME 两种模式，含图片/表格提取）。
- `packages/dingtalk` — `@yq-workflow/dingtalk`：钉钉文档异步导出 Markdown（提交 → 轮询 → 下载三步流程封装）。

### apps（应用层，各自 esbuild 打包）

- `apps/yunqudev` — `@yq-workflow/yunqudev`：opencode 研发 agent 插件（plugin.ts + skills + scripts + utils），依赖全部 4 个 API 包。8 步状态机驱动从任务到 MR 的完整开发流程，支持 Figma/钉钉文档自动拉取、E2E 测试、MR 评审处理。`dist/` 不入库，通过 `pnpm publish:plugin` 发布到独立插件仓库 `yunqudev-plugin.git`。
- `apps/webhook` — `@yq-workflow/webhook`：GitLab MR 合并 → Teambition 状态联动 Fastify 服务 + 可合并/review note 邮件通知。依赖 teambition + gitlab。esbuild 单文件 bundle + Docker 一键部署。
- `apps/teambition-oauth-server` — `@yq-workflow/teambition-oauth-server`：四平台 OAuth token 兑换/刷新服务（Teambition + GitLab + Figma + 钉钉），plugin 免登前置，持有 APP_SECRET 等机密。
- `apps/e2e-platform` — `@yq-workflow/e2e-platform`：E2E 测试管理平台（Fastify + SQLite + Midscene.js + Puppeteer + React 19 前端）。管理测试用例、测试套件、测试运行，支持从 Teambition Open API 导入用例，通过 Midscene.js AI 驱动浏览器执行。

## 凭证配置

凭证分两条路径（不同 app 用不同机制）：

- **plugin（yunqudev）— OAuth 免登**：用户无需手写任何凭证文件。broker 地址与应用 ID 已硬编码进插件脚本。首次使用时调 `yunqudev_login` 工具（参数 `platform: teambition|gitlab|figma|dingtalk`），自动打开浏览器完成 OAuth，写入 `~/.yq-workflow/user-token.json`（token 自动刷新）。
- **webhook / oauth-server — 手动配置**：用 `~/.yq-workflow/secrets.json`（开发机共享）或环境变量 `YQ_WORKFLOW_CONFIG=<路径>`（生产，兼容旧版 `GW_CONFIG`）。webhook 需要 `teambition.{APP_ID,APP_SECRET,ORG_ID,OPERATOR_ID}` + `gitlab.{TOKEN,API_BASE,webhookSecret}`；oauth-server 需要 `TB_APP_ID/TB_APP_SECRET/GITLAB_APP_ID/GITLAB_APP_SECRET/FIGMA_APP_ID/FIGMA_APP_SECRET/DINGTALK_APP_KEY/DINGTALK_APP_SECRET` 等环境变量（详见各 app README）。

## 常用命令

```bash
pnpm install          # 装依赖
pnpm typecheck        # 全员 tsc --noEmit
pnpm build            # 构建 plugin + webhook 产物
pnpm test             # 全部测试
pnpm verify           # 构建 + 类型检查 + 测试 + lint + 格式化（发版前必跑）
pnpm lint             # ESLint 检查
pnpm format           # Prettier 格式化
```

各包独立验证：

- yunqudev：`pnpm --filter @yq-workflow/yunqudev verify`（build + typecheck + test）
- webhook：`pnpm --filter @yq-workflow/webhook test` / `build`
- e2e-platform：`pnpm --filter @yq-workflow/e2e-platform test`

## 构建说明

- **yunqudev 分发**：`apps/yunqudev/src/{scripts,utils}/*.ts` + `opencode/plugin.ts` 经多入口 esbuild 打包到 `dist/opencode/`（内联全部 `@yq-workflow/*` 包与 turndown/linkedom）。`dist/` 不入库，通过 `pnpm publish:plugin` 推到独立插件仓库 `yunqudev-plugin.git`（用户安装源）。改 `src/` 后跑 `pnpm build` 重新生成。
- **webhook 部署**：`pnpm --filter @yq-workflow/webhook docker` 产出 Docker 镜像（`node:24-alpine` 基础镜像，内含 `server.bundle.js` + `cli.bundle.js`），`bash deploy/deploy.sh <server>` 一键上传部署。
- **e2e-platform 部署**：`docker compose up` 起服务（端口 3001），server 静态托管 web 前端产物。

## 端到端验证

- **yunqudev**：`pnpm --filter @yq-workflow/yunqudev verify` + 在 opencode 装 yunqudev-plugin 跑「开始任务 <tb-id>」全流程。
- **webhook**：`pnpm --filter @yq-workflow/webhook test` + Docker 起服务 `curl /healthz` + 模拟 GitLab merge event。
- **e2e-platform**：`pnpm --filter @yq-workflow/e2e-platform test` + `docker compose up` 访问 `http://localhost:3001`。

## 更多文档

- [docs/architecture.md](./docs/architecture.md) — 完整架构与各模块设计说明（每个模块解决什么问题、为什么存在）。
- 各 app 内的 README.md — 部署、配置、API 细节。
- `docs/superpowers/specs/` — 各功能模块的设计文档与实现计划（历史决策记录）。
