# /start 前置配置检查 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** 让 `/start` 在会话中途执行时，落盘任务前先做"依赖 + 凭证"检查，缺失则触发引导（解决 SessionStart 时机已过导致引导断裂的问题）。

**Architecture:** 把 `checkConfig.mjs` 的就绪判断抽成纯函数导出 `evaluateConfig()` + 引导文案函数 `buildGuidance()`；`fetchTaskOnStart.mjs` 落盘前调用它们作为前置守卫，不就绪则回 additionalContext 并跳过落盘；`start` skill 的 SKILL.md 补前置守卫说明。复用现有 `.*start` UserPromptExpansion hook，不新增文件/hook/依赖。

**Tech Stack:** Node.js ESM（mjs）、Claude Code hooks（UserPromptExpansion / SessionStart）、slash command skill。

---

## File Structure

| 文件                           | 责任                                                      | 改动类型                           |
| ------------------------------ | --------------------------------------------------------- | ---------------------------------- |
| `scripts/checkConfig.mjs`      | 配置就绪判断 + 引导文案；SessionStart hook 与手动模式入口 | 重构（抽导出，行为等价）+ 新增导出 |
| `scripts/fetchTaskOnStart.mjs` | `/start` 编排器：先验就绪、再落盘                         | 新增前置守卫调用                   |
| `skills/start/SKILL.md`        | skill 正文：progress.md 驱动 + 前置守卫说明               | 补两段文档                         |

---

### Task 1: 在 checkConfig.mjs 抽出 `evaluateConfig()` 与 `buildGuidance()` 纯函数

**Files:**

- Modify: `scripts/checkConfig.mjs`（新增两个导出函数，`hookMode`/`manualMode` 复用）

- [x] **Step 1: 新增 `evaluateConfig()` 导出**

在 `findMissing()` 函数（约第 70-72 行）之后、`hookMode()` 之前插入。它聚合 `ensureDeps()` 与 `findMissing()`，返回结构化结果：

```javascript
/**
 * 评估插件本地配置就绪状态：聚合依赖安装结果与缺失凭证。
 * 纯函数（无 IO 副作用，仅读文件），供 hook 与编排器共用。
 * @returns {{ ready: boolean, missing: Array<{section:string,key:string,desc:string}>, deps: { ok: boolean, message?: string, installed?: boolean } }}
 */
function evaluateConfig() {
  const deps = ensureDeps()
  const missing = findMissing(loadSecrets())
  return {
    ready: missing.length === 0 && deps.ok,
    missing,
    deps,
  }
}
```

- [x] **Step 2: 新增 `buildGuidance()` 导出**

紧接 `evaluateConfig()` 之后插入。它把 `{ready, missing, deps}` 组装成引导文案字符串（复用现有 `hookMode` 里 messages 的拼装逻辑，使其可被编排器复用）：

```javascript
/**
 * 根据就绪评估结果，组装塞入 hook additionalContext 的引导文案。
 * 就绪则返回 null（调用方据此决定是否输出）。
 * @param {{ ready: boolean, missing: Array, deps: { ok: boolean, message?: string } }} result
 * @returns {string | null}
 */
function buildGuidance(result) {
  if (result.ready) return null
  const messages = []
  if (!result.deps.ok) {
    messages.push(
      `插件 npm 依赖未就绪：${result.deps.message}\n` +
        `请在插件目录手动执行：cd ${PLUGIN_ROOT} && pnpm install`,
    )
  }
  if (result.missing.length > 0) {
    const list = result.missing.map((f) => `- ${f.section}.${f.key}（${f.desc}）`).join('\n')
    messages.push(
      `插件本地凭证尚未配置完整，缺失项：\n${list}\n\n` +
        `请用对话方式逐项询问用户提供上述凭证（说明每项用途），收集齐后写入：\n` +
        `${SECRETS_FILE}\n` +
        `结构示例：\n` +
        '{\n' +
        '  "teambition": { "APP_ID": "", "APP_SECRET": "", "ORG_ID": "", "OPERATOR_ID": "" },\n' +
        '  "gitlab": { "API_BASE": "http://10.0.0.110/api/v4", "TOKEN": "" }\n' +
        '}\n' +
        '（该文件已被 .gitignore 忽略，仅存本地。）填写完成后此提示不再出现。',
    )
  }
  return messages.join('\n\n---\n\n')
}
```

- [x] **Step 3: 重构 `hookMode()` 复用新导出（行为等价）**

把原 `hookMode(missing, deps)` 整个函数体（约第 75-108 行）替换为调用 `evaluateConfig()` + `buildGuidance()`。新签名 `hookMode()` 无参：

```javascript
/** hook 模式：全部就绪静默；依赖失败或凭证缺失输出 additionalContext 驱动 Claude 引导。 */
function hookMode() {
  const guidance = buildGuidance(evaluateConfig())
  if (!guidance) return
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'SessionStart',
        additionalContext: guidance,
      },
    }),
  )
}
```

- [x] **Step 4: 重构 `manualMode()` 复用新导出（行为等价）**

原 `manualMode(missing, deps)` 替换为调用 `evaluateConfig()`：

```javascript
/** 手动模式：以可读文本打印依赖安装结果与缺失凭证。 */
function manualMode() {
  const { deps, missing } = evaluateConfig()
  if (deps.installed) console.log('✓ 已自动安装 npm 依赖')
  if (!deps.ok) console.log(`✗ ${deps.message}`)
  if (missing.length === 0) {
    console.log('✓ 本地凭证配置齐全')
    return
  }
  console.log(`以下凭证尚未配置（编辑 ${SECRETS_FILE}）：`)
  for (const f of missing) {
    console.log(`  - ${f.section}.${f.key}：${f.desc}`)
  }
}
```

- [x] **Step 5: 更新入口调用（无参）**

把文件末尾的入口（约第 124-128 行）从分别计算 `deps`/`missing` 再传入，改为直接调用无参函数：

```javascript
const isHook = process.argv.includes('--hook')
if (isHook) hookMode()
else manualMode()
```

- [x] **Step 6: 添加 ESM 导出**

在文件末尾（入口调用之后或之前均可，导出不受执行顺序影响）追加，供编排器导入：

```javascript
export { evaluateConfig, buildGuidance }
```

- [x] **Step 7: 语法校验**

Run: `node --check scripts/checkConfig.mjs`
Expected: 无输出，退出码 0。

- [x] **Step 8: 验证 hook 模式既有行为不回归（凭证齐全态）**

Run: `node scripts/checkConfig.mjs --hook`
Expected: 无输出、退出码 0（凭证齐全时静默，与改动前一致）。

- [x] **Step 9: 验证手动模式既有行为不回归**

Run: `node scripts/checkConfig.mjs`
Expected: 打印 `✓ 本地凭证配置齐全`（或缺失项清单，取决于当前 secrets），与改动前一致。

- [x] **Step 10: 验证纯函数可直接导入**

Run:

```bash
node --input-type=module -e "import('./scripts/checkConfig.mjs').then(m => { const r = m.evaluateConfig(); console.log('ready:', r.ready, 'missingLen:', r.missing.length); console.log('guidance:', m.buildGuidance(r) ? 'has-text' : 'null'); })"
```

Expected: 打印 `ready: true missingLen: 0` 与 `guidance: null`（凭证齐全时）。

- [x] **Step 11: Commit**

```bash
git add scripts/checkConfig.mjs
git commit -m "refactor: checkConfig 抽出 evaluateConfig/buildGuidance 供编排器复用"
```

---

### Task 2: fetchTaskOnStart.mjs 落盘前插入前置配置守卫

**Files:**

- Modify: `scripts/fetchTaskOnStart.mjs`（import 新导出 + 步骤 2 之后插入守卫）

- [x] **Step 1: import 新导出**

在现有 import 区（约第 4-8 行）追加一行：

```javascript
import { evaluateConfig, buildGuidance } from './checkConfig.mjs'
```

- [x] **Step 2: 在解析 shortId 之后插入前置守卫**

在"从 command_args 提取 shortId"（步骤 2，约第 22-26 行）的 `if (ids.length === 0) { process.exit(0) }` 之后、"调用 getTbTask.mjs 拉取"（步骤 3）之前，插入前置检查。注意异常兜底不阻断（遵守现有非阻塞契约）：

```javascript
// 2.5 前置配置守卫：落盘任务前先确认依赖 + 凭证就绪。未就绪则只回引导、跳过落盘，
//     让会话内（SessionStart 时机已过的场景）也能触发启动引导。检查自身异常不阻断。
try {
  const config = evaluateConfig()
  if (!config.ready) {
    const guidance = buildGuidance(config)
    if (guidance) {
      process.stdout.write(
        JSON.stringify({
          hookSpecificOutput: {
            hookEventName: 'UserPromptExpansion',
            additionalContext: guidance,
          },
        }),
      )
    }
    process.exit(0)
  }
} catch (err) {
  // 配置检查是尽力而为的前置守卫：自身故障不得阻断 /start，继续走原落盘流程
  process.stderr.write(`[fetchTaskOnStart] 配置检查异常，已跳过守卫：${err.message}\n`)
}
```

- [x] **Step 3: 语法校验**

Run: `node --check scripts/fetchTaskOnStart.mjs`
Expected: 无输出，退出码 0。

- [x] **Step 4: 验证场景 1（凭证齐全，正常落盘不回归）**

Run:

```bash
printf '%s' '{"command_args":"LTNQ-19930"}' | node scripts/fetchTaskOnStart.mjs
```

Expected: stdout 输出含"任务已落盘到 workflow"的 additionalContext；`workflow/LTNQ-19930/` 下生成 `task.json/task.md/progress.md`（验证后该 id 数据已属正常产物，无需清理）。

- [x] **Step 5: 验证场景 2（凭证缺失触发引导、不落盘）**

临时清空凭证：先备份，再清 TOKEN，跑脚本，再恢复。

```bash
cp openapi/secrets.local.json /tmp/secrets.bak.json
node --input-type=module -e "import('node:fs').then(({readFileSync,writeFileSync})=>{const p='openapi/secrets.local.json';const j=JSON.parse(readFileSync(p,'utf8'));j.gitlab=j.gitlab||{};j.gitlab.TOKEN='';writeFileSync(p,JSON.stringify(j,null,2))})"
```

清空 TOKEN 后，对一个**尚未落盘的新 id** 跑脚本（避免被场景 1 残留文件干扰判断）：

```bash
printf '%s' '{"command_args":"LTNQ-12630"}' | node scripts/fetchTaskOnStart.mjs
```

Expected: stdout 输出含"本地凭证尚未配置完整…缺失项：- gitlab.TOKEN"的 additionalContext；**不**含"任务已落盘"；`workflow/LTNQ-12630/` 目录**不存在**（未落盘）。

- [x] **Step 6: 恢复凭证**

Run:

```bash
mv /tmp/secrets.bak.json openapi/secrets.local.json
```

验证恢复：`node scripts/checkConfig.mjs` 应打印 `✓ 本地凭证配置齐全`。

- [x] **Step 7: 验证守卫异常不阻断（可选，构造 evaluateConfig 抛错路径较难，跳过自动化，code review 确认 try/catch 覆盖即可）**

确认 Step 2 的 try/catch 包裹整个 `evaluateConfig() + buildGuidance()` 调用块，catch 内仅写 stderr 警告、不 `process.exit`（异常时自然 fall-through 到后续落盘流程）。

- [x] **Step 8: Commit**

```bash
git add scripts/fetchTaskOnStart.mjs
git commit -m "feat: /start 落盘前前置配置检查，会话中途可触发启动引导"
```

---

### Task 3: start skill 补前置守卫与"重发 /start"说明

**Files:**

- Modify: `skills/start/SKILL.md`（第 12 行现有引用块后插入前置守卫说明；workflow 段末补"重发 /start"衔接说明）

- [x] **Step 1: 在第 12 行引用块后插入前置守卫说明**

在现有这段之后：

```markdown
> “获取任务详情”已由 `/start` 的 hook 完成（`${CLAUDE_PLUGIN_ROOT}/workflow/$0/progress.md` 已勾选）。因此进入本 skill 时，只要“切换开发分支”未勾选，**立刻**推进它——切换分支之后才是读取任务详情、开始编码。
```

插入新的引用块：

```markdown
> **前置守卫**：若读不到 `${CLAUDE_PLUGIN_ROOT}/workflow/$0/progress.md`（配置未就绪、任务尚未落盘），**不要推进流程**。此时 hook 已给出"补凭证/装依赖"的 additionalContext——依此引导用户逐项提供，收齐后写入 `openapi/secrets.local.json`（已 `.gitignore`，仅存本地），然后**重新执行 `/start $0`**。重发会重新触发 hook，配置就绪后正常落盘并进入本流程。
```

- [x] **Step 2: 验证 SKILL.md 语法（frontmatter 完整、无残留占位）**

Run: `sed -n '1,6p' skills/start/SKILL.md`
Expected: frontmatter 五行（name/argument-hint/description/allowed-tools/---）完整。

- [x] **Step 3: Commit**

```bash
git add skills/start/SKILL.md
git commit -m "docs: start skill 补前置配置守卫与重发 /start 衔接说明"
```

---

### Task 4: 端到端手动验证

**Files:** 无（仅验证）

- [x] **Step 1: 全量验证 SessionStart hook 不回归**

Run: `node scripts/checkConfig.mjs --hook`
Expected: 凭证齐全时无输出、退出码 0（首启兜底链路完好）。

- [x] **Step 2: 全量验证场景 1（齐全 → 正常落盘 + 进入流程）**

凭证齐全下，`/start <某真实 id>`，观察：hook 回"任务已落盘"，skill 进入后从"切换开发分支"推进。符合则场景 1 通过。

- [x] **Step 3: 全量验证场景 2+3（缺失 → 引导 → 填齐 → 自动继续）**

临时清空 `openapi/secrets.local.json` 的 `gitlab.TOKEN`（用 Task 2 Step 5 的备份/恢复手法），在新会话或同会话执行 `/start <某 id>`：

- 观察引导出现、任务**未**落盘（`workflow/<id>/` 不存在）；
- 引导用户填回 TOKEN 并写盘后，Claude **重新执行 `/start <id>`**；
- 本次正常落盘、skill 从"切换开发分支"推进。

验证完毕务必恢复 `secrets.local.json`：`git status openapi/secrets.local.json` 应 clean（已被忽略）。

- [x] **Step 4: 确认未引入新依赖/新文件**

Run: `git status --porcelain && echo "---" && git diff --stat HEAD~3`
Expected: 改动仅限 `scripts/checkConfig.mjs`、`scripts/fetchTaskOnStart.mjs`、`skills/start/SKILL.md` 三个文件；无 `package.json`/`pnpm-lock.yaml` 变更；无新增文件。
