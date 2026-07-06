# yq-workflow 插件迁移到 opencode 设计

- 日期：2026-07-06
- 分支：`feat/migrate-to-opencode`
- 状态：待审阅

## 1. 背景与目标

现有 `apps/plugin/` 是一个 **Claude Code 插件**，集成 Teambition 任务管理与 GitLab MR 流程：给定一个 Teambition 任务，插件按 8 步状态机推进开发流程（拉任务 → 切分支 → 分析代码 → 编码 → 准备提交 → 提交代码 → 选评审人 → 创建 MR 留痕）。

本设计把它**完全替换为 opencode 插件**（删除 Claude Code 专用部分，后续只维护 opencode 一个宿主），并要求：

1. **跨宿主可移植**：源码一份，按目标宿主各自编译产物。首期落地 opencode，未来可适配 Codex。
2. **仍是完整的「插件」单元**：有清晰边界、统一安装入口，用各宿主原生插件方式安装，不是散落的 skill 文件集合。
3. **保留现有确定性逻辑投资**：devFlow 编排器与原子脚本（19 个）作为宿主无关的 CLI 实现层复用。

## 2. 现状概览（Claude Code 插件架构）

```
apps/plugin/
├── .claude-plugin/{plugin.json,marketplace.json}   # Claude Code 元数据/市场
├── src/
│   ├── hooks/         # Claude Code 专用事件钩子
│   │   ├── task-dispatch.ts         # TaskCreated/TaskCompleted 流程引擎（跑 auto 步）
│   │   ├── allow-plugin-internals.ts # PreToolUse 权限放行
│   │   └── fetchTaskOnStart.ts      # UserPromptExpansion：/start 初始化状态机+注入 context
│   ├── scripts/       # 19 个确定性 CLI（devFlow 编排器 + 原子操作）
│   └── utils/         # progress.ts 状态机、rtfToMarkdown 等
├── skills/{start,branch,commit,mr,code-review-expert}/SKILL.md  # 5 个子 skill
├── scripts/build.ts   # esbuild 多入口打包
└── dist/              # 入库产物（零安装分发）
```

**核心运行机制（task 驱动）**：

- `/start <tb-id>` 触发 `UserPromptExpansion` hook → 初始化 `workflow/<tbId>/progress.json`（8 步全 pending）+ 注入 additionalContext。
- AI 据 context 一次性 `TaskCreate` 8 个 task（`subject="yunqudev:<步骤名>"`、`description="<tbId>"`）。
- `task-dispatch` hook 监听 `TaskCreated`/`TaskCompleted`：
  - `TaskCreated` → 跑首个 active auto 步（`获取任务详情`/`切换分支`/`提交代码`/`创建MR留痕`）。
  - `TaskCompleted` → 标该步 done，链式跑下一个 auto 步。
- 智能步（`分析代码`/`编码`/`准备提交`/`选择评审人`）由 Claude 自做，完成后 `TaskUpdate` 标 completed 触发 hook 继续。
- auto 步失败 `exit 2` 阻断反馈。
- 步骤间靠 `workflow/<tbId>/*.json` 交接（`commit-msg.json`、`assignee.json`、`origin-branch.json` 等）。

## 3. 目标架构（opencode）

### 3.1 产物目录

`apps/plugin/` 重命名为 **`apps/yunqudev/`**：

```
apps/yunqudev/
├── src/
│   ├── scripts/       # 确定性 CLI（devFlow + 原子操作），宿主无关，保留并扩展
│   └── utils/         # progress.ts、rtfToMarkdown 等
├── skills/            # 跨宿主共享层（所有 target 用同一份 skill）
│   └── yunqudev/SKILL.md   # 流程指引（宿主中立表述）
├── opencode/          # opencode 宿主层（仅放各宿主专属入口）
│   └── plugin.ts      # 插件入口：注册 custom tools
├── scripts/build.ts   # esbuild 打包，支持 --target <host>
├── dist/              # 入库产物，按 target 分子目录
│   ├── scripts/       # 宿主无关 CLI（所有 target 共用）
│   └── opencode/      # --target opencode 产物（plugin.js + scripts/ + .agents/skills 布局）
├── package.json
└── README.md
```

**删除**：`.claude-plugin/`、`src/hooks/`（全部 Claude Code 专用）、原 `skills/` 5 个子目录（收敛进单个 `skills/yunqudev/SKILL.md`）。

### 3.2 opencode 技术形态：plugin.ts + custom tools + skill + scripts

四层分工：

| 层 | 职责 | 形态 |
|----|------|------|
| **plugin.ts** | opencode 插件入口，注册 custom tools | TypeScript 模块，导出 `Plugin` 函数 |
| **custom tools** | 包装 devFlow 子命令，AI 调用的工具接口 | `yunqudev_*` 系列 tool |
| **skill (SKILL.md)** | 流程指引：8 步顺序、关卡、错误处理、code review | Markdown，宿主中立表述 |
| **scripts (devFlow CLI)** | 确定性实现层，被 tools spawn 调用 | 宿主无关 node CLI |

AI **调 custom tools**（非裸 bash），tool 内部 spawn 插件自带的 scripts CLI（plugin.ts 用 `import.meta.url` 推导自身位置，定位同包 scripts，无需外部环境变量）。

### 3.3 custom tools 设计

plugin.ts 注册以下 tools（每个对应 devFlow 一个子命令，用 `tool()` helper + Zod schema）：

| tool | 参数 | 行为 | 对应 devFlow |
|------|------|------|-------------|
| `yunqudev_init` | `tbId: string` | 初始化项目内 progress.json | `devFlow init <id>` |
| `yunqudev_next` | `tbId: string` | 返回首个未完成步名 + 是否 auto | `devFlow next <id>` |
| `yunqudev_fetch` | `tbId: string` | 拉任务、生成 task.md；成功标「获取任务详情」done | `devFlow fetch <id>` |
| `yunqudev_branch` | `tbId: string`, `originBranch?: string` | 切换分支；成功标 done + 记 branch | `devFlow branch <id> [--origin-branch <v>]` |
| `yunqudev_commit` | `tbId: string`, `subject: string`, `body?: string`, `footer?: string[]` | 组装规范 commit 并提交 | `devFlow commit <id> --subject ... [--body ...] [--footer ...]` |
| `yunqudev_post` | `tbId: string`, `assigneeId: number` | push + 创建 MR + teambition 留痕 | `devFlow post <id> --assignee-id <n>` |
| `yunqudev_mark` | `tbId: string`, `step: string`, `status: "doing"\|"done"\|"failed"` | 智能步完成后标记状态 | `devFlow mark <id> <step> <status>` |
| `yunqudev_merge_members` | `tbId: string` | 取 GitLab 项目可评审成员列表 | `gitlabMergeMembers.js` |

**关键简化**：交接文件（`commit-msg.json`、`assignee.json`、`origin-branch.json`）不再需要——参数直接经 tool 传入。`progress.json` 仍是唯一状态真相。

### 3.4 devFlow CLI 扩展

scripts 层在现有 19 个脚本基础上：

- **新增** `init <id>`：在项目 `.yunqudev/workflow/<id>/` 初始化 progress.json（吸收原 `fetchTaskOnStart` 逻辑）。
- **新增** `next <id>`：输出首个未完成步名 + `auto` 标志。
- **新增** `mark <id> <step> <status>`：标记步骤状态。
- **改造** `fetch`/`branch`/`commit`/`post`：内部成功后自动 `markStep(done)`，失败 `markStep(failed)` 并非零退出。
- **改造** workflow 目录定位：从 `${CLAUDE_PLUGIN_ROOT}/workflow/` 改为**项目根** `.yunqudev/workflow/`（从 CWD 向上找 `.git` 定位项目根）。
- **保留** 现有原子脚本（`getTbTask`/`createBranch`/`createCommit`/`createMr`/`afterMrTrace`/`gitlabMergeMembers` 等）。
- **删除** hooks 相关调用链（task-dispatch 已不存在）。

### 3.5 流程编排（task 驱动 → AI 调 tools 自主编排）

```
用户："开始任务 <tb-id>"
  ↓ AI 加载 yunqudev skill
yunqudev_init(tbId)              # 初始化状态机
loop:
  yunqudev_next(tbId) → step     # 取下一步
  if step 是 auto 步:
    调对应 tool (fetch/branch/commit/post)   # tool 内部自带状态更新
  else (智能步):
    AI 自做（分析/编码/准备提交信息/选评审人）
    yunqudev_mark(tbId, step, "done")
  关卡处 AI 主动询问用户确认（提交前、提 MR 前）
until 全部 done → 汇报
```

**失去 hook 错误阻断**：靠 tool 返回值（成功/失败 + stderr 摘要）+ skill 指引处理。常见错误：缺凭证（fetch 退出码 10）→ AI 对话索取写入 `~/.yq-workflow/secrets.json`；缺 sprintId 映射（branch 退出码 2）→ AI 问 originBranch 后作 `yunqudev_branch` 参数重试。

### 3.6 code review（宿主中立）

现「准备提交」阶段派 sub agent 调 `code-review-expert`。迁移后 SKILL.md 用**宿主中立表述**："派子代理做 code review（非交互，P0/P1 暂停等确认）"。具体工具交给 AI/宿主：opencode 下用 `task`（subagent_type: general），未来 Codex 用其等价机制。

## 4. 状态与路径约定

| 项 | 旧位置 | 新位置 |
|----|--------|--------|
| progress.json | `${CLAUDE_PLUGIN_ROOT}/workflow/<tbId>/progress.json` | `<项目根>/.yunqudev/workflow/<tbId>/progress.json` |
| task.md / branch.json 等运行态 | 同上目录 | 同上目录（项目内） |
| scripts CLI | 插件目录内 | 插件目录内（随插件包分发，plugin.ts 用 `import.meta.url` 自定位） |
| 凭证 | `~/.yq-workflow/secrets.json` | 不变（已宿主无关） |

devFlow CLI 从 CWD 向上查找 `.git` 定位项目根，据此解析 `.yunqudev/workflow/`。

## 5. 构建系统

`scripts/build.ts` 用 esbuild：

- **scripts 打包**（宿主无关，所有 target 共用）：多入口打包 `src/scripts/` + `src/utils/` 下 `.ts`（排除 test），内联 `@yq-workflow/teambition`、`@yq-workflow/gitlab`、`turndown`、`linkedom`。输出 `dist/scripts/`。
- **`--target opencode`**（默认）：打包 `opencode/plugin.ts` → `dist/opencode/plugin.js`，`@opencode-ai/plugin` 标记为 external（运行时由 opencode 宿主提供）；拷贝顶层 `skills/` → `dist/opencode/.agents/skills/`（`.agents/skills/` 为 opencode 识别的 agent-compatible 跨宿主路径）；拷贝 `dist/scripts/` → `dist/opencode/scripts/`（作为插件内部实现文件随插件分发，plugin.ts 用 `import.meta.url` 定位）。
- **`--target codex`**（未来）：生成 Codex 形态产物，布局与 frontmatter 适配 Codex 约定。
- **`--target all`**：依次构建所有支持的宿主。

`opencode/plugin.ts` 的类型与运行时 helper（`Plugin`、`tool`）来自 `@opencode-ai/plugin`，需加入 `apps/yunqudev/package.json` 的 `devDependencies`；esbuild 打包时将其列为 external。

`dist/` 入库（零安装分发），按 target 分子目录。

## 6. 分发与安装

### 6.1 skill 跨宿主一致性

skill 是**所有 agent 宿主共享的同一份内容**，源码在顶层 `skills/yunqudev/SKILL.md`。产物统一安装到 **`.agents/skills/yunqudev/SKILL.md`**（agent-compatible 路径）——opencode 已原生识别该路径，未来 Codex 等 AGENTS.md 体系宿主预期同样兼容。各 target 的差异化只体现在专属入口（`plugin.js` / 未来 codex 入口），skill 始终同源、同路径、同内容，杜绝跨宿主漂移。

### 6.2 分发

构建出符合各宿主插件规范的产物，用户用宿主原生方式安装。**scripts 是插件的内部实现文件，随插件包一起分发**（不单独安装到用户目录），plugin.ts 用 `import.meta.url` 定位同包 scripts：

- **opencode 插件**：用 opencode 原生方式安装——
  - 本地：把 `dist/opencode/` 内容放 `.opencode/plugins/`（`yunqudev.js` + 同目录 `scripts/`）+ `.agents/skills/yunqudev/SKILL.md`；或
  - npm：发布 npm 包（包含 `plugin.js` + `scripts/`），`opencode.json` 的 `plugin: ["@yq-workflow/yunqudev"]`，opencode 自动 bun install 到缓存。
- 不引入自定义 install 脚本。

README 记录安装步骤。

## 7. 凭证

沿用 `~/.yq-workflow/secrets.json`（结构：`{ teambition: {APP_ID,APP_SECRET,ORG_ID,OPERATOR_ID}, gitlab: {TOKEN,API_BASE} }`），加载顺序：环境变量 `YQ_WORKFLOW_CONFIG` → `~/.yq-workflow/secrets.json`。

删除 `checkConfig` 的 SessionStart hook 模式（hook 不存在了）。保留 manual 模式，且 `devFlow fetch` 内置配置门禁：缺凭证时退出码 10 + stderr 引导，AI 读到后对话索取写入 secrets.json。

## 8. 触发方式

纯自然语言：用户说「开始任务 <tb-id>」/「开发 <tb-id>」，AI 据 skill `description` 加载 yunqudev skill。不依赖 slash command（保持宿主中立；opencode commands 配置不纳入）。

## 9. 测试策略

- 保留 `src/utils/*.test.ts`（progress、rtfToMarkdown）。
- 新增 devFlow 状态管理子命令（`init`/`next`/`mark`）与 workflow 目录定位（项目根解析）的单测。
- plugin.ts 的 custom tools 因依赖 spawn 与外部凭证，以集成/手动验证为主。
- 全包测试命令沿用：`pnpm --filter @yq-workflow/yunqudev test`（包名随目录改名调整）。

## 10. 迁移影响

### 10.1 包名与目录

- `apps/plugin/` → `apps/yunqudev/`。
- `package.json` 的 `name`：`@yq-workflow/plugin` → `@yq-workflow/yunqudev`。
- 根 `pnpm-workspace.yaml` 自动识别新目录，无需改。
- 根 `package.json` 的 scripts（`build`/`test`/`verify` 等 `-r` 递归命令）自动覆盖，无需改。

### 10.2 根目录文档同步

- `AGENTS.md`：「apps/plugin — Claude Code 插件」→「apps/yunqudev — opencode 插件」；构建命令描述（`pnpm build` 含义等）同步更新。
- `CLAUDE.md`：同上，`apps/plugin` 引用全部改为 `apps/yunqudev`，并去掉「Claude Code 插件」表述。
- `apps/yunqudev/README.md`：重写（安装改为 opencode 方式、用法改为自然语言触发、开发命令更新）。

### 10.3 不受影响

- `packages/teambition`、`packages/gitlab`：无变化，仍被 scripts 依赖。
- `apps/webhook`：无变化。

## 11. 非目标（YAGNI）

- 不做 Codex 适配的实际代码（仅在设计/构建上预留 `--target codex` 扩展点）。
- 不保留 Claude Code 兼容（完全替换，删除 `.claude-plugin/` 与 hooks）。
- 不引入 opencode commands（slash command）配置。
- 不引入自定义 install 脚本。
- 不做 plugin.ts 的权限放行 hook（opencode 用 `permission` 配置，按需后续再加）。

## 12. 未决/未来项

- **Codex 适配**：待 Codex 插件/skill 机制明确后，新增 `--target codex` 与对应 `codex/` 宿主层。
- **opencode 权限预放行**：若 AI 调 tools 频繁触发权限询问，再考虑 `opencode.json` 的 `permission` 配置或 plugin.ts 内 `tool.execute.before` 处理。
- **code review 子 skill 是否独立**：当前收敛进单个 SKILL.md；若指引过长，未来可拆 `skills/yunqudev-code-review/`，但保持「一个插件单元」边界。
