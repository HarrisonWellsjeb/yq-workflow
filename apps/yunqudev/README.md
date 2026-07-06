# yunqudev

yunqu 研发 agent 插件：集成 Teambition 任务管理与 GitLab MR 流程。给定一个 Teambition 任务，插件会按流程拉取任务、切换分支、编码、提交并提 MR、同时回写 Teambition。

## 安装

在 Claude Code 中依次执行：

```text
/plugin marketplace add http://yunqutech.gitlab.com/jie.bao/yunqudev-plugin.git
/plugin install yunqudev@yunqudev-marketplace
```

> `yunqutech.gitlab.com` 是私有 GitLab。若 add 报错通常是本地 git 拉不到仓库：用 SSH 时确认本机 key 已加到 GitLab 账号，用 HTTPS 时建议用 GitLab Personal Access Token 作为密码（勾选 `read_repository`）。

## 配置凭证

插件首次启动会自检凭证，缺失时会在会话里引导你逐项填写到 `openapi/secrets.local.json`，需准备：

- **Teambition**：`APP_ID`、`APP_SECRET`、`ORG_ID`、`OPERATOR_ID`（开放平台应用 ID / 密钥、组织 ID、当前操作者账号 ID）
- **GitLab**：`TOKEN`（Personal Access Token）

若无法自行获取 Teambition 凭证，请联系管理员协助提供。

外部依赖已打包进插件，**无需 `pnpm install` / npm**，clone 即用。

## 使用

```text
/yunqudev:start <tb-id>
```

传入 Teambition 任务 ID。插件会自动拉取任务详情，随后按步骤推进开发流程（切换分支 → 分析代码并编码 → 提交代码 → 提 MR 并回写 Teambition），每一步会与你确认后再继续。

## 开发（维护者）

源码在 `src/`，构建产物全部输出到 `dist/`（自包含插件目录：`scripts/`、`hooks/`、`utils/`、`skills/`、`assets/`、`.claude-plugin/`、`package.json`）。`dist/` 入库用于零安装分发，用户 clone 即用、无需 `pnpm install`。

研发脚本（见 `package.json`）：

- `pnpm build` — esbuild 打包 `src/` + 拷贝静态资源 → 生成完整 `dist/`。
- `pnpm test` — 跑 `src/utils/*.test.ts`。
- `pnpm verify` — **发版前必跑**：重新构建 + 校验 `dist/` 未过期（`git diff --exit-code apps/plugin/dist`，失败说明 `src/` 改了但 `dist/` 没重提交）+ 类型检查 + 跑测试。

流程：改 `src/` → `pnpm build` → 一起提交源码与 `dist/` → `pnpm verify` 应全过。

### 发布到插件仓库

```sh
pnpm publish:plugin    # 构建 + 将 dist/ 产物推送到 yunqudev-plugin.git
```

插件仓库（`yunqudev-plugin.git`）根目录 = `dist/` 内容（纯产物、无源码）。用户通过 Claude Code 市场安装时自动 clone 该仓库。
