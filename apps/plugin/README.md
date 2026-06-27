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

外部依赖（`turndown`/`linkedom`）由 esbuild 打包成自包含的 `utils/rtfToMarkdown.mjs`（产物已提交，用户 clone 即用、无需安装）。源码在 `src/rtfToMarkdown.mjs`。

研发脚本（见 `package.json`）：

- `pnpm build` — 重新打包 `src/rtfToMarkdown.mjs` → `utils/rtfToMarkdown.mjs`（产物须随源码一起提交）。
- `pnpm test` — 跑 `utils/*.test.mjs`。
- `pnpm verify` — **发版前必跑**：重新打包 + 校验产物未过期（`git diff --exit-code utils/rtfToMarkdown.mjs`，失败说明 `src/` 改了但产物没重提交）+ 跑测试。

流程：改 `src/rtfToMarkdown.mjs` → `pnpm build` → 一起提交源码与产物 → `pnpm verify` 应全过。`devDependencies`（esbuild/turndown/linkedom）仅开发与构建用，不入运行时。
