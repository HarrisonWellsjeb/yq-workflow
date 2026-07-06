# 设计：/start 流程前置配置检查（解决会话中途无法触发启动引导）

- 日期：2026-06-25
- 状态：已实现（commits 9141f2e → b8d7bd3，通过 spec/质量/端到端三轮 review）

## 背景与问题

插件的"启动引导"由 `scripts/checkConfig.mjs` 在 **SessionStart hook** 中触发：会话首启时检查 npm 依赖与本地凭证（`openapi/secrets.local.json`），凭证缺失则输出 `additionalContext` 驱动 Claude 引导用户逐项提供。

**根因**：SessionStart 只在会话**首次启动那一瞬间**触发一次。当插件在会话已开启后才生效、或用户想在中途补凭证时，该时机已过，`checkConfig.mjs` 不再被调用，引导链路断裂。

## 目标

让"依赖 + 凭证检查与引导"在**已开启的会话**中也能被触发，且零打扰、不重复实现。

## 方案选型

核心约束：`start` skill 的 `allowed-tools` 仅含 `Skill/TaskCreate/TaskUpdate/TaskList/TaskGet`，**不含 Bash**，因此前置检查必须走 hook 机制（hook 能执行 node，不受 skill 工具限制）。

三个候选方案：

- **方案 A（采纳）**：复用现有 `.*start` 的 UserPromptExpansion hook，在 `fetchTaskOnStart.mjs` 落盘任务前插入配置检查。零新增 hook、零新增文件，复用 `checkConfig.mjs` 既有逻辑。
- **方案 B**：新增独立 hook + 独立脚本 `checkConfigOnStart.mjs`。职责分离但多一个文件与 hook，且检查/落盘先后依赖隐式 hook 执行顺序。
- **方案 C**：在 `start` skill 正文里前置检查。❌ skill 无 Bash，无法真正读取 `secrets.local.json` 验证凭证，不可靠。

选 A：与现有"hook 落盘 + skill 驱动"架构最契合，改动最小。

## 设计

### 职责划分与改动点

把 `checkConfig.mjs` 的"配置是否就绪"判断抽成纯函数导出，`fetchTaskOnStart.mjs` 落盘前先调用它作为前置守卫。

| 文件                           | 改动                                                                                                    |
| ------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `scripts/checkConfig.mjs`      | 抽 `evaluateConfig()` 与 `buildGuidance()` 导出；`hookMode/manualMode` 改为调用它们（行为等价重构）     |
| `scripts/fetchTaskOnStart.mjs` | 落盘前调 `evaluateConfig()`；不就绪则用 `buildGuidance` 回 additionalContext 并跳过落盘；异常兜底不阻断 |
| `skills/start/SKILL.md`        | 补两段：①前置守卫（progress.md 不存在 ⇒ 引导补凭证）；②补齐后重新执行 `/start <id>`                     |
| `hooks/hooks.json`             | 不改（复用现有 `.*start` UserPromptExpansion hook，按数组顺序执行）                                     |

不新增文件、不新增 hook、不引入依赖。SessionStart hook 保留（首启兜底）。

### 新增导出（checkConfig.mjs）

- `evaluateConfig()`：纯函数。内部跑现有 `ensureDeps()` + `findMissing()`，返回：
  - `{ ready: boolean, missing: Field[], deps: { ok: boolean, message?: string, installed?: boolean } }`
  - `ready === !(missing.length > 0) && deps.ok`
- `buildGuidance(result)`：根据 `{ready, missing, deps}` 返回塞入 `additionalContext` 的引导文本（依赖未就绪提示 + 缺失凭证清单 + `secrets.local.json` 结构示例）。`hookMode` 复用它。

### 数据流

**场景 1 — 凭证齐全（正常路径，行为不变）**

```
/start LTNQ-19930
  → UserPromptExpansion hook → fetchTaskOnStart.mjs
    → evaluateConfig() 返回 ready:true
    → 落盘 task.json + 生成 task.md + 初始化 progress.md
    → 回 additionalContext："任务已落盘…"（现状不变）
  → start skill 读 progress.md，推进"切换开发分支"…
```

**场景 2 — 凭证缺失（新路径，会话中途触发引导）**

```
/start LTNQ-19930
  → UserPromptExpansion hook → fetchTaskOnStart.mjs
    → evaluateConfig() 返回 ready:false（缺 gitlab.TOKEN）
    → buildGuidance() 组装引导文案
    → 回 additionalContext（引导填凭证），跳过落盘 → exit 0
  → Claude 据引导逐项询问用户、收齐后写入 secrets.local.json
```

**场景 3 — 填齐后自动继续**

Claude 在写完 `secrets.local.json` 后，**重新执行一次 `/start <id>`**（等价于用户再敲一次）。重发会重新触发 `fetchTaskOnStart.mjs`，这次 `evaluateConfig()` 返回 `ready:true`，正常落盘并进入 skill。无需改任何代码即可衔接，仅靠 `start` skill 的 SKILL.md 说明告知 Claude 该动作。

UserPromptExpansion 的 additionalContext 与 skill 的关系：当 hook 回的是"补凭证"引导而非"任务已落盘"，skill 进入时读 `workflow/$0/progress.md` 会发现它**不存在**（落盘/初始化被跳过）。因此 skill 需明确：

> 读不到 `workflow/$0/progress.md` 时，视为"配置未就绪、任务尚未落盘"，不推进流程，转而依据 hook 给的 additionalContext 引导补凭证，补齐后重新执行 `/start <id>`。

### 错误处理（沿用现有"非阻塞"契约）

`fetchTaskOnStart.mjs` 现有契约：任何失败都不阻断 /start（exit 0 + stderr 警告）。前置检查遵守同一契约：

1. **`evaluateConfig()` 抛错**：try/catch 兜住 → 写 stderr 警告 → **不阻断落盘**，继续走原落盘流程。配置检查是尽力而为的前置守卫，不应因其故障使整个 /start 失效。
2. **依赖未就绪但凭证齐全**（`deps.ok === false && missing.length === 0`）：`ready` 判 `false`，`buildGuidance` 优先给"手动 `pnpm install`"提示，不落盘。
3. **依赖与凭证都缺**：`buildGuidance` 按"依赖 → 凭证"顺序两条都提示。

### 幂等性

- 凭证齐全时每次 `/start` 调 `evaluateConfig()`：`ensureDeps()` 有 `node_modules` 存在即跳过的短路，`findMissing()` 纯读无副作用。幂等安全。
- 场景 3 重发 `/start`：`fetchTaskOnStart.mjs` 步骤 7 已有"`progress.md` 存在则保留"保护，重发只刷新任务数据、不覆盖进行中进度。与现状一致，幂等安全。

### 验证方式（无单测框架，手动验证）

1. **场景 1（就绪正常落盘）**：凭证齐全下 `node scripts/fetchTaskOnStart.mjs` 喂 `{command_args:"LTNQ-19930"}` 的 stdin → 断言输出"任务已落盘"additionalContext，且 `workflow/LTNQ-19930/` 含 `task.json/task.md/progress.md`。
2. **场景 2（缺失触发引导）**：临时清空 `secrets.local.json` 的 `gitlab.TOKEN` → 同样喂 stdin → 断言输出变为"补凭证"引导、无落盘（`workflow/` 不新增该 id）→ 恢复 TOKEN。
3. **纯函数**：`node -e` 直接 import `evaluateConfig/buildGuidance`，断言 `ready` 布尔与 `missing` 列表正确。
4. **既有行为不回归**：`node scripts/checkConfig.mjs --hook`（齐/缺两态）与 `node scripts/checkConfig.mjs`（手动模式）输出与改动前一致——`hookMode/manualMode` 仅改为调用新导出，逻辑等价。
