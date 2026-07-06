# yunqudev

yunqu 研发 agent 插件（opencode）：集成 Teambition 任务管理与 GitLab MR 流程。给定一个 Teambition 任务，插件按 8 步状态机推进开发流程（拉任务 → 切分支 → 编码 → 提交 → 提 MR → 回写 Teambition）。

## 架构

四层分工，一份源码按 `--target` 编译多宿主产物：

- **plugin.ts**（opencode 宿主层）：注册 8 个 `yunqudev_*` custom tools，spawn scripts。
- **skill**（`skills/yunqudev/SKILL.md`）：跨宿主统一的流程指引（8 步、关卡、错误处理）。
- **scripts**（`src/scripts/`）：宿主无关的确定性 CLI（devFlow 编排器 + 原子操作）。
- **utils**（`src/utils/`）：progress 状态机、projectRoot 定位、rtfToMarkdown。

## 安装

### scripts 随插件分发

scripts 是插件内部实现文件，随 plugin 包一起分发，plugin.ts 用 `import.meta.url` 自定位。

### opencode（本地）

把 `dist/opencode/` 内容放到项目或全局配置目录：

- 插件入口：`.opencode/plugins/yunqudev.js`（+ 同目录 `scripts/`、`assets/`）
- skill：`.agents/skills/yunqudev/SKILL.md`

### opencode（npm）

发布 npm 包后，在 `opencode.json` 配置：

```json
{ "plugin": ["@yq-workflow/yunqudev"] }
```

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

流程：改源码 → `pnpm build` → 一起提交源码与 `dist/`。
