# yunqudev

yunqu 研发 agent 插件（opencode）：集成 Teambition 任务管理与 GitLab MR 流程。给定一个 Teambition 任务，插件按 8 步状态机推进开发流程（拉任务 → 切分支 → 编码 → 提交 → 提 MR → 回写 Teambition）。

## 架构

四层分工，一份源码按 `--target` 编译多宿主产物：

- **plugin.ts**（opencode 宿主层）：注册 11 个 `yunqudev_*` custom tools（含 2 个 OAuth 登录工具），spawn scripts。
- **skill**（`skills/yunqudev/SKILL.md`）：跨宿主统一的流程指引（8 步、关卡、错误处理）。
- **scripts**（`src/scripts/`）：宿主无关的确定性 CLI（devFlow 编排器 + 原子操作）。
- **utils**（`src/utils/`）：progress 状态机、projectRoot 定位、rtfToMarkdown。

## 安装

用户通过独立插件仓库 `yunqudev-plugin.git` 安装（由 `pnpm publish:plugin` 发布）。两种方式：

**自动安装（推荐）**——在 opencode 会话粘贴：

```
Fetch and follow instructions from http://yunqutech.gitlab.com/common/tools/yunqu-workflow/yunqudev-plugin/-/raw/main/INSTALL.md
```

opencode 读取 INSTALL.md，自动写入 plugin 配置。

**手动安装**——在 `~/.config/opencode/opencode.json`（全局）或项目根 `opencode.json`（项目级）配置：

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": [
    "yunqudev-plugin@git+http://yunqutech.gitlab.com/common/tools/yunqu-workflow/yunqudev-plugin.git"
  ]
}
```

> 安装文档（README.md / INSTALL.md）由 `apps/yunqudev/dist-opencode-{readme,install}.md` 维护，build 时拷贝到 `dist/opencode/`，随 `pnpm publish:plugin` 发布到独立插件仓库 `yunqudev-plugin.git`。

## 首次登录

插件零配置——broker 地址与应用 ID 都已内置于脚本。重启 opencode 后，调 `yunqudev_login` / `yunqudev_login_gitlab` 工具（或直接开始任务，缺凭证时会自动引导），插件打开浏览器完成 OAuth 授权，自动写入 `~/.yq-workflow/user-token.json`。登录一次永久有效（token 自动刷新）。

## 使用

1. 在目标项目的 opencode 会话里，说「开始任务 <tb-id>」（tb-id 是 Teambition 任务短编号，形如 `LTNQ-19995`）。
2. 首次使用会引导 OAuth 登录 Teambition 和 GitLab（各一次，自动打开浏览器）。
3. 登录后插件自动推进 8 步流程：拉任务 → 切分支 → 分析编码 → 提交 → 提 MR → 回写 Teambition。进度实时同步到 opencode 的 Todos 面板。
4. 流程中有两处关卡会询问你：编码完成后问是否提交、提交后问是否提 MR。

## 开发（维护者）

- `pnpm build` — esbuild 打包 scripts + `--target opencode` 产物到 `dist/`。
- `pnpm test` — 跑 `src/utils/*.test.ts`。
- `pnpm verify` — **发版前必跑**：build + typecheck + test。
- `pnpm publish:plugin`（根目录）— 把 `dist/opencode/` 推到独立插件仓库 `yunqudev-plugin.git`（用户安装源）。

流程：改源码 → `pnpm build` → `pnpm publish:plugin` 发布到插件仓库（源码仓库不入库 `dist/`）。
