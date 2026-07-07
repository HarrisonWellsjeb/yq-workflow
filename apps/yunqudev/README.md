# yunqudev

yunqu 研发 agent 插件（opencode）：集成 Teambition 任务管理与 GitLab MR 流程。给定一个 Teambition 任务，插件按 8 步状态机推进开发流程（拉任务 → 切分支 → 编码 → 提交 → 提 MR → 回写 Teambition）。

## 架构

四层分工，一份源码按 `--target` 编译多宿主产物：

- **plugin.ts**（opencode 宿主层）：注册 8 个 `yunqudev_*` custom tools，spawn scripts。
- **skill**（`skills/yunqudev/SKILL.md`）：跨宿主统一的流程指引（8 步、关卡、错误处理）。
- **scripts**（`src/scripts/`）：宿主无关的确定性 CLI（devFlow 编排器 + 原子操作）。
- **utils**（`src/utils/`）：progress 状态机、projectRoot 定位、rtfToMarkdown。

## 安装

dist 入库（零安装分发），用 git URL 模式安装。在 `~/.config/opencode/opencode.json`（全局）或项目根 `opencode.json`（项目级，可提交 git 让团队共享）配置：

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": [
    "@yq-workflow/yunqudev@git+http://yunqutech.gitlab.com/jie.bao/yunqudev-plugin.git"
  ]
}
```

opencode 启动时用 bun 从独立插件仓库 clone（根目录 = `dist/opencode/` 产物，无源码）并加载 `plugin.js`。scripts 随插件分发，plugin.ts 用 `import.meta.url` 定位同包 scripts。

> 插件仓库 `yunqudev-plugin.git` 由维护者用 `pnpm publish:plugin` 发布（build + 推送 dist 产物），与本 monorepo 分离。

## 配置凭证

插件首次拉任务时会自检凭证，缺失时工具返回 code=10 并在 stderr 引导。凭证写入 `~/.yq-workflow/secrets.json`：

```json
{
  "teambition": { "APP_ID": "", "APP_SECRET": "", "ORG_ID": "", "OPERATOR_ID": "" },
  "gitlab": { "API_BASE": "http://10.0.0.110/api/v4", "TOKEN": "" }
}
```

## 使用

在 opencode 中说「开始任务 <tb-id>」，AI 自动加载 yunqudev skill 并按流程推进。

## 开发（维护者）

- `pnpm build` — esbuild 打包 scripts + `--target opencode` 产物到 `dist/`。
- `pnpm test` — 跑 `src/utils/*.test.ts`。
- `pnpm verify` — **发版前必跑**：build + git diff 校验 dist 未过期 + typecheck + test。
- `pnpm publish:plugin`（根目录）— 把 `dist/opencode/` 推到独立插件仓库 `yunqudev-plugin.git`（用户安装源）。

流程：改源码 → `pnpm build` → 一起提交源码与 `dist/` → `pnpm publish:plugin` 发布到插件仓库。
