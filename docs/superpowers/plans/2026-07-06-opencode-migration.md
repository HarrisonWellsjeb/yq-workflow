# yq-workflow 插件迁移到 opencode 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 `apps/plugin/`（Claude Code 插件）完全替换为 `apps/yunqudev/`（opencode 插件），保留 devFlow CLI 投资并以 plugin.ts + custom tools + skill + scripts 四层架构落地。

**Architecture:** 一份源码，`build --target opencode` 编译产物。plugin.ts 注册 8 个 `yunqudev_*` custom tools（薄适配层，spawn scripts），skill（SKILL.md）承载全部流程决策智能（跨宿主中立），scripts（devFlow 等 CLI）是宿主无关实现层。状态机 `progress.json` 移到项目 `.yunqudev/workflow/`，scripts 随插件包分发（plugin.ts 用 `import.meta.url` 自定位）。

**Tech Stack:** TypeScript (ESM)、esbuild、node:test、`@opencode-ai/plugin`、`@yq-workflow/teambition`、`@yq-workflow/gitlab`、turndown、linkedom、pnpm workspace。

## Global Constraints

- 全 TypeScript（`.ts`），ESM（`"type": "module"`），产物 `.js`。
- 函数签名写 JSDoc 注释；**不写多余注释**（代码自解释）。
- 用中文回复用户（AGENTS.md 约定）。
- 插件 `dist/` 入库（零安装分发）；禁止手改 `dist/`，只能 `pnpm build`。
- 发版前必跑 `pnpm verify`（全包）。
- 凭证目录 `~/.yq-workflow/secrets.json`（宿主无关，沿用）。
- workflow 状态目录：`<项目根>/.yunqudev/workflow/<tbId>/`（从 CWD 向上找 `.git` 定位项目根）。
- skill 安装路径统一 `.agents/skills/yunqudev/`（agent-compatible 跨宿主）。
- scripts 随插件包分发，plugin.ts 用 `import.meta.url` 定位同包 scripts。
- Node ≥18。

---

## Task 1: 重命名与脚手架

把 `apps/plugin/` 重命名为 `apps/yunqudev/`，删除 Claude Code 专用文件，创建 opencode 宿主层与共享 skill 目录骨架。

**Files:**
- Rename: `apps/plugin/` → `apps/yunqudev/`
- Delete: `apps/yunqudev/.claude-plugin/`（整目录）
- Delete: `apps/yunqudev/src/hooks/`（整目录，3 个文件）
- Delete: `apps/yunqudev/src/scripts/fetchTaskOnStart.ts`（UserPromptExpansion hook，逻辑吸收进 devFlow init）
- Delete: `apps/yunqudev/skills/{start,branch,commit,mr,code-review-expert}/`（5 个旧子 skill 目录）
- Delete: `apps/yunqudev/dist/`（旧 Claude Code 产物，重新构建）
- Create: `apps/yunqudev/opencode/`（宿主层目录）
- Create: `apps/yunqudev/skills/yunqudev/`（共享 skill 目录）
- Modify: `apps/yunqudev/package.json`（name、description）
- Modify: 根 `.gitignore`（路径前缀）

**Interfaces:**
- Produces: 目录骨架 `apps/yunqudev/{src/{scripts,utils}, opencode/, skills/yunqudev/, scripts/, package.json}`，供后续任务填充。

- [ ] **Step 1: git mv 重命名**

```bash
git mv apps/plugin apps/yunqudev
```

- [ ] **Step 2: 删除 Claude Code 专用文件**

```bash
git rm -r apps/yunqudev/.claude-plugin apps/yunqudev/src/hooks apps/yunqudev/dist
git rm apps/yunqudev/src/scripts/fetchTaskOnStart.ts
git rm -r apps/yunqudev/skills/start apps/yunqudev/skills/branch apps/yunqudev/skills/commit apps/yunqudev/skills/mr apps/yunqudev/skills/code-review-expert
```

- [ ] **Step 3: 创建新目录骨架**

```bash
mkdir -p apps/yunqudev/opencode apps/yunqudev/skills/yunqudev
```

- [ ] **Step 4: 更新 package.json**

把 `apps/yunqudev/package.json` 改为：

```json
{
  "name": "@yq-workflow/yunqudev",
  "version": "3.0.0",
  "private": true,
  "type": "module",
  "description": "yunqu 研发 agent 插件（opencode）：集成 Teambition 任务管理与 GitLab MR 流程",
  "scripts": {
    "build": "tsx scripts/build.ts",
    "typecheck": "tsc --noEmit",
    "test": "node --import tsx --test src/utils/*.test.ts",
    "verify": "tsx scripts/build.ts && git -C ../.. diff --exit-code apps/yunqudev/dist && pnpm typecheck && pnpm test"
  },
  "dependencies": {
    "@yq-workflow/gitlab": "workspace:*",
    "@yq-workflow/teambition": "workspace:*"
  },
  "devDependencies": {
    "@opencode-ai/plugin": "latest",
    "@types/turndown": "^5.0.6",
    "linkedom": "^0.18.12",
    "turndown": "^7.2.4"
  },
  "engines": {
    "node": ">=18"
  }
}
```

- [ ] **Step 5: 更新 .gitignore 路径前缀**

把根 `.gitignore` 中所有 `apps/plugin/` 引用替换为 `apps/yunqudev/`，并新增项目级 `.yunqudev/` 忽略。改后相关行：

```
# yunqudev 运行时态(不入库)
apps/yunqudev/dist/workflow
apps/yunqudev/dist/cache

# 项目级 yunqudev 运行态(各项目自生,不入库)
.yunqudev/
```

（webhook 段保持不变；末尾注释里 `apps/plugin/dist` 改为 `apps/yunqudev/dist`。）

- [ ] **Step 6: 验证目录结构**

```bash
ls apps/yunqudev
```

预期：`opencode/  scripts/  skills/  src/  package.json  README.md  tsconfig.json`（无 `.claude-plugin`、无 `src/hooks`、`skills/` 下只有 `yunqudev/`）。

- [ ] **Step 7: 提交**

```bash
git add -A && git commit -m "refactor: apps/plugin 重命名为 apps/yunqudev,删除 Claude Code 专用文件"
```

---

## Task 2: projectRoot helper（TDD）

创建共享 helper：从 CWD 向上找 `.git` 定位项目根，解析 `.yunqudev/workflow/` 与 `.yunqudev/cache/`。供所有 scripts 使用，替代旧的 `resolve(__dirname, '..', 'workflow')`。

**Files:**
- Create: `apps/yunqudev/src/utils/projectRoot.ts`
- Test: `apps/yunqudev/src/utils/projectRoot.test.ts`

**Interfaces:**
- Produces:
  - `resolveProjectRoot(start?: string): string` — 返回项目根（含 `.git` 的目录）；未找到回退到 `start`（默认 `process.cwd()`）。
  - `resolveWorkflowRoot(start?: string): string` — `<项目根>/.yunqudev/workflow`。
  - `resolveCacheDir(start?: string): string` — `<项目根>/.yunqudev/cache`。

- [ ] **Step 1: 写失败测试**

创建 `apps/yunqudev/src/utils/projectRoot.test.ts`：

```typescript
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveProjectRoot, resolveWorkflowRoot, resolveCacheDir } from './projectRoot'

/** 创建临时项目根（含 .git 文件）+ 子目录，返回 {root, sub}。 */
function tmpProject(): { root: string; sub: string } {
  const root = mkdtempSync(join(tmpdir(), 'proj-root-'))
  writeFileSync(join(root, '.git'), '') // .git 文件（worktree）也算项目根
  const sub = join(root, 'a', 'b', 'c')
  mkdirSync(sub, { recursive: true })
  return { root, sub }
}

test('resolveProjectRoot 从子目录向上找到含 .git 的根', () => {
  const { root, sub } = tmpProject()
  assert.equal(resolveProjectRoot(sub), root)
  rmSync(root, { recursive: true })
})

test('resolveProjectRoot 未找到 .git 时回退到 start', () => {
  const dir = mkdtempSync(join(tmpdir(), 'no-git-'))
  assert.equal(resolveProjectRoot(dir), dir)
  rmSync(dir, { recursive: true })
})

test('resolveWorkflowRoot 拼到 .yunqudev/workflow', () => {
  const { root, sub } = tmpProject()
  assert.equal(resolveWorkflowRoot(sub), join(root, '.yunqudev', 'workflow'))
  rmSync(root, { recursive: true })
})

test('resolveCacheDir 拼到 .yunqudev/cache', () => {
  const { root, sub } = tmpProject()
  assert.equal(resolveCacheDir(sub), join(root, '.yunqudev', 'cache'))
  rmSync(root, { recursive: true })
})
```

- [ ] **Step 2: 跑测试确认失败**

```bash
pnpm --filter @yq-workflow/yunqudev test
```

预期：FAIL（`Cannot find module './projectRoot'`）。

- [ ] **Step 3: 写实现**

创建 `apps/yunqudev/src/utils/projectRoot.ts`：

```typescript
import { existsSync } from 'node:fs'
import { dirname, resolve, join } from 'node:path'

/**
 * 从起点目录向上查找项目根（含 .git 文件或目录的目录）；未找到回退到 start。
 * @param start 起点目录（默认 process.cwd()）
 * @returns 项目根绝对路径
 */
export function resolveProjectRoot(start: string = process.cwd()): string {
  let dir = resolve(start)
  for (;;) {
    if (existsSync(join(dir, '.git'))) return dir
    const parent = dirname(dir)
    if (parent === dir) return resolve(start)
    dir = parent
  }
}

/**
 * workflow 目录：<项目根>/.yunqudev/workflow。
 * @param start 起点目录（默认 process.cwd()）
 */
export function resolveWorkflowRoot(start: string = process.cwd()): string {
  return join(resolveProjectRoot(start), '.yunqudev', 'workflow')
}

/**
 * 项目级缓存目录：<项目根>/.yunqudev/cache。
 * @param start 起点目录（默认 process.cwd()）
 */
export function resolveCacheDir(start: string = process.cwd()): string {
  return join(resolveProjectRoot(start), '.yunqudev', 'cache')
}
```

- [ ] **Step 4: 跑测试确认通过**

```bash
pnpm --filter @yq-workflow/yunqudev test
```

预期：PASS（progress + rtfToMarkdown + projectRoot 全过）。

- [ ] **Step 5: 提交**

```bash
git add apps/yunqudev/src/utils/projectRoot.ts apps/yunqudev/src/utils/projectRoot.test.ts
git commit -m "feat: 新增 projectRoot helper(项目根定位 + workflow/cache 目录解析)"
```

---

## Task 3: 改造 scripts 的 workflow 与 cache 定位

把 11 个脚本里的 `resolve(__dirname, '..', 'workflow')` / `resolve(__dirname, '..', 'workflow', ...)` 全部改为 `resolveWorkflowRoot()`；`gitlabMergeMembers.ts` 的 cache 改为 `resolveCacheDir()`。`createBranch.ts` 的 `assets/sprintId2branch.md` 保持 `__dirname` 相对（插件自带静态资源）。

**Files (Modify):**
- `apps/yunqudev/src/scripts/getTbTask.ts:117` — `resolve(dirname(fileURLToPath(import.meta.url)), '..', 'workflow')` → `resolveWorkflowRoot()`
- `apps/yunqudev/src/scripts/createBranch.ts:11` — `resolve(__dirname, '..', 'workflow')` → `resolveWorkflowRoot()`（`sprintMapPath` 第 12 行保持不变）
- `apps/yunqudev/src/scripts/createCommit.ts:11` — 同上
- `apps/yunqudev/src/scripts/createMr.ts:15` — 同上
- `apps/yunqudev/src/scripts/afterMrTrace.ts:17` — 同上
- `apps/yunqudev/src/scripts/genTbTaskMd.ts:8` — 同上
- `apps/yunqudev/src/scripts/getBranchMeta.ts:10` — 同上
- `apps/yunqudev/src/scripts/saveMrMeta.ts:11` — 同上
- `apps/yunqudev/src/scripts/addTaskComment.ts:54` — `resolve(__dirname, '..', 'workflow', tbId, name)` → `resolve(resolveWorkflowRoot(), tbId, name)`
- `apps/yunqudev/src/scripts/updateDefectReason.ts:44,53` — 同 addTaskComment 模式
- `apps/yunqudev/src/scripts/updateTaskTfs.ts:41` — 同 addTaskComment 模式
- `apps/yunqudev/src/scripts/gitlabMergeMembers.ts:8,26` — PLUGIN_ROOT cache 改 `resolveCacheDir()`

**Interfaces:**
- Consumes: `resolveWorkflowRoot`, `resolveCacheDir` from Task 2.
- Produces: 所有脚本读写 workflow 数据时定位到项目 `.yunqudev/workflow/`，gitlab 缓存到 `.yunqudev/cache/`。

**统一改法（以 createCommit.ts 为例）：**

```typescript
// 顶部 import 增加
import { resolveWorkflowRoot } from '../utils/projectRoot'
// 删除：const workflowRoot = resolve(__dirname, '..', 'workflow')
// 改为：
const workflowRoot = resolveWorkflowRoot()
```

对 `addTaskComment.ts` / `updateDefectReason.ts` / `updateTaskTfs.ts` 这类没有顶层 `workflowRoot` 变量、直接内联 `resolve(__dirname, '..', 'workflow', ...)` 的，把内联表达式改为 `resolve(resolveWorkflowRoot(), tbId, name)`，并删除已不再使用的 `__dirname`（若该文件无其它 `__dirname` 引用）。

- [ ] **Step 1: 改 8 个带顶层 workflowRoot 变量的脚本**

对 `getTbTask.ts`、`createBranch.ts`、`createCommit.ts`、`createMr.ts`、`afterMrTrace.ts`、`genTbTaskMd.ts`、`getBranchMeta.ts`、`saveMrMeta.ts`：
1. 加 `import { resolveWorkflowRoot } from '../utils/projectRoot'`（genTbTaskMd 注意现有 import 用了 `.js` 后缀，统一不加后缀）。
2. `const workflowRoot = resolve(__dirname, '..', 'workflow')` → `const workflowRoot = resolveWorkflowRoot()`。
3. `getTbTask.ts` 的 outDir 表达式 `resolve(dirname(fileURLToPath(import.meta.url)), '..', 'workflow')` → `resolveWorkflowRoot()`，并删除因此不再使用的 `dirname`/`fileURLToPath` import（若无其它引用）。

注意 `createBranch.ts` 的 `const sprintMapPath = resolve(__dirname, '..', 'assets', 'sprintId2branch.md')` **保持不变**（assets 随插件分发）。

- [ ] **Step 2: 改 3 个内联 workflow 路径的脚本**

对 `addTaskComment.ts`、`updateDefectReason.ts`、`updateTaskTfs.ts`：把 `resolve(__dirname, '..', 'workflow', tbId, name)` 改为 `resolve(resolveWorkflowRoot(), tbId, name)`，加 import；删除无其它引用的 `__dirname`。

- [ ] **Step 3: 改 gitlabMergeMembers.ts 的 cache 路径**

```typescript
// 顶部 import 增加
import { resolveCacheDir } from '../utils/projectRoot'
// 删除：const PLUGIN_ROOT = join(__dirname, '..')
// cache 路径改为：
cacheFile: join(resolveCacheDir(), 'gitlab', 'merge-members.json'),
```
删除因此不再使用的 `join` import（若无其它引用）。

- [ ] **Step 4: 清理 afterMrTrace.ts 的 legacy progress.md 逻辑**

`afterMrTrace.ts` 第 155-167 行操作 `progress.md`（markdown 勾选）是旧 Claude Code 时代遗留，新设计用 `progress.json`（由 devFlow mark 管理）。删除第 155-167 行整段 `if (allOk) { ... }` 里的 progress.md 读写，改为：

```typescript
const allOk = actions.every((a) => traced.actions[a.key]?.ok)
if (allOk) {
  log(`${ticket} 留痕完成`)
} else {
  log(`${ticket} 留痕未全部成功（详见 trace.log），重跑本命令补做`)
}
```

（状态机的 `创建MR留痕` 步骤标记改由 devFlow post 统一管理，见 Task 4。）

- [ ] **Step 5: 类型检查**

```bash
pnpm --filter @yq-workflow/yunqudev typecheck
```

预期：PASS（无类型错误）。

- [ ] **Step 6: 提交**

```bash
git add apps/yunqudev/src/scripts apps/yunqudev/src/utils
git commit -m "refactor: scripts workflow/cache 定位改为项目根 .yunqudev/"
```

---

## Task 4: devFlow 新增 init/next/mark + auto 状态更新（TDD）

devFlow 新增 `init`/`next`/`mark` 三个子命令；`fetch`/`branch`/`commit`/`post` 成功后自动 `markStep(done)`、失败 `markStep(failed)`；workflow 目录改用 `resolveWorkflowRoot()`。

**Files:**
- Modify: `apps/yunqudev/src/scripts/devFlow.ts`
- Test: `apps/yunqudev/src/utils/devFlow.test.ts`（新增，测 dispatch 纯逻辑）

**Interfaces:**
- Consumes: `resolveWorkflowRoot` (Task 2)、`initProgress`/`readProgress`/`markStep`/`setBranch`/`findNextActive`/`STATUS`/`STEPS_DEF` (progress.ts)。
- Produces devFlow 子命令契约（供 plugin.ts Task 5 包装）：
  - `devFlow init <id>` → 初始化 progress.json（已存在则保留），stdout 输出 `{ok, path}`。
  - `devFlow next <id>` → stdout 输出 `{step: {name, auto, status} | null}`。
  - `devFlow mark <id> <step> <status>` → 标记并 stdout 输出 `{ok}`。
  - `devFlow fetch <id>` → 拉任务，成功自动 markStep「获取任务详情」done。
  - `devFlow branch <id> [--origin-branch <v>]` → 切分支，成功自动 markStep「切换分支」done + setBranch。
  - `devFlow commit <id> --subject <s> [--body <s>] [--footer <s>]...` → 提交，成功自动 markStep「提交代码」done。
  - `devFlow post <id> --assignee-id <n>` → push+MR+留痕，成功自动 markStep「创建MR留痕」done。

- [ ] **Step 1: 重写 devFlow.ts**

把 `apps/yunqudev/src/scripts/devFlow.ts` 完整替换为：

```typescript
#!/usr/bin/env node
/**
 * devFlow — 开发流程编排器（确定性自动化 CLI）。
 *
 * 被 opencode plugin.ts 的 custom tools spawn 调用。子命令：
 *   init   <id>                          初始化 progress.json（已存在则保留）
 *   next   <id>                          输出首个未完成步 {step:{name,auto,status}|null}
 *   mark   <id> <step> <status>          标记步骤状态（pending/doing/done/failed）
 *   fetch  <id>                          配置门禁 → 拉任务 → 生成 task.md；成功标 done
 *   branch <id> [--origin-branch <v>]    切换分支；成功标 done + setBranch
 *   commit <id> --subject <s> [...]      组装并提交；成功标 done
 *   post   <id> --assignee-id <n>        push → MR → teambition 留痕；成功标 done
 *
 * 退出码：0 成功；2 branch 无 sprintId 映射；10 fetch 配置未就绪；1 其它错误。
 */
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveWorkflowRoot } from '../utils/projectRoot'
import {
  initProgress,
  readProgress,
  markStep,
  setBranch,
  findNextActive,
  STATUS,
  STEPS_DEF,
} from '../utils/progress'
import { evaluateConfig, buildGuidance } from './checkConfig'
import { generateMd } from './genTbTaskMd'

const __dirname = dirname(fileURLToPath(import.meta.url))

const EXIT_OK = 0
const EXIT_NO_MAPPING = 2
const EXIT_CONFIG = 10
const EXIT_ERR = 1

interface ParsedArgs {
  positional: string[]
  flags: Record<string, string | string[] | boolean>
}

/** 解析 argv：非 -- token 收为位置参数；--key value / --flag / 可重复 --key。 */
function parseArgs(argv: string[], booleans: string[] = [], arrays: string[] = []): ParsedArgs {
  const positional: string[] = []
  const flags: Record<string, string | string[] | boolean> = {}
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i]!
    if (t.startsWith('--')) {
      const key = t.slice(2)
      if (booleans.includes(key)) flags[key] = true
      else if (arrays.includes(key)) {
        const cur = flags[key]
        const arr = Array.isArray(cur) ? cur : []
        arr.push(argv[++i]!)
        flags[key] = arr
      } else flags[key] = argv[++i]!
    } else {
      positional.push(t)
    }
  }
  return { positional, flags }
}

/** 以继承 stdio 运行 scripts/ 下脚本，返回其退出码。 */
function runScript(name: string, extra: string[]): number {
  const res = spawnSync('node', [join(__dirname, name), ...extra], { stdio: 'inherit' })
  return res.status ?? EXIT_ERR
}

/** 成功则 markStep done、失败则 markStep failed 并返回错误码。 */
function finalize(tbId: string, step: string, code: number): number {
  const wf = resolveWorkflowRoot()
  if (code === EXIT_OK) markStep(wf, tbId, step, STATUS.DONE)
  else markStep(wf, tbId, step, STATUS.FAILED)
  return code
}

/** init：初始化 progress.json（已存在则保留）。 */
async function initCmd(id: string): Promise<number> {
  const wf = resolveWorkflowRoot()
  initProgress(wf, id)
  console.log(JSON.stringify({ ok: true, path: join(wf, id, 'progress.json') }))
  return EXIT_OK
}

/** next：输出首个未完成步。 */
function nextCmd(id: string): number {
  const wf = resolveWorkflowRoot()
  const progress = readProgress(wf, id)
  if (!progress) {
    console.error(`[devFlow next] ${id} 的 progress.json 不存在，请先 init`)
    return EXIT_ERR
  }
  const active = findNextActive(progress)
  console.log(JSON.stringify({ step: active }))
  return EXIT_OK
}

/** mark：标记步骤状态。 */
function markCmd(id: string, step: string, status: string): number {
  const wf = resolveWorkflowRoot()
  if (!['pending', 'doing', 'done', 'failed'].includes(status)) {
    console.error(`[devFlow mark] 非法 status：${status}`)
    return EXIT_ERR
  }
  markStep(wf, id, step, status as (typeof STATUS)[keyof typeof STATUS])
  console.log(JSON.stringify({ ok: true }))
  return EXIT_OK
}

/** fetch：配置门禁 → 拉任务 → 生成 task.md。 */
async function fetchCmd(id: string): Promise<number> {
  const config = evaluateConfig()
  if (!config.ready) {
    const g = buildGuidance(config)
    if (g) process.stderr.write(g + '\n')
    process.stderr.write('\n[devFlow fetch] 本地配置未就绪（退出码 10）。\n')
    return finalize(id, '获取任务详情', EXIT_CONFIG)
  }
  if (runScript('getTbTask.js', ['--short-ids', id, '--out']) !== EXIT_OK)
    return finalize(id, '获取任务详情', EXIT_ERR)
  try {
    await generateMd(id)
  } catch (err) {
    process.stderr.write(
      `[devFlow fetch] 生成 ${id} 的 task.md 失败（非阻断）：${(err as Error).message}\n`,
    )
  }
  return finalize(id, '获取任务详情', EXIT_OK)
}

/** branch：切换分支。 */
function branchCmd(id: string, flags: Record<string, string | string[] | boolean>): number {
  const args = ['--short-id', id]
  if (flags['origin-branch']) args.push('--origin-branch', String(flags['origin-branch']))
  if (flags['dry-run']) args.push('--dry-run')
  const br = runScript('createBranch.js', args)
  if (br === EXIT_NO_MAPPING) {
    process.stderr.write(
      '\n[devFlow branch] sprintId 无映射（退出码 2）。询问 originBranch 后带 --origin-branch 重跑。\n',
    )
    return finalize(id, '切换分支', EXIT_NO_MAPPING)
  }
  if (br !== EXIT_OK) return finalize(id, '切换分支', EXIT_ERR)
  // 成功：读 branch.json 记录分支名到 progress
  const wf = resolveWorkflowRoot()
  let branch = ''
  try {
    const fs = await import('node:fs')
    const meta = JSON.parse(
      fs.readFileSync(join(wf, id, 'branch.json'), 'utf8'),
    ) as { branch?: string }
    branch = meta.branch ?? ''
  } catch {
    /* 忽略 */
  }
  if (branch) setBranch(wf, id, branch)
  return finalize(id, '切换分支', EXIT_OK)
}

/** commit：组装规范 commit-msg 并提交。 */
function commitCmd(id: string, flags: Record<string, string | string[] | boolean>): number {
  if (!flags.subject) {
    process.stderr.write(
      '用法: devFlow commit <id> --subject <简述> [--body <详细>] [--footer <页脚>]...\n',
    )
    return EXIT_ERR
  }
  const args = ['--subject', String(flags.subject), '--tb-id', id]
  if (flags.body) args.push('--body', String(flags.body))
  const rawFooter = flags.footer
  const footers: string[] = Array.isArray(rawFooter)
    ? rawFooter.map(String)
    : rawFooter
      ? [String(rawFooter)]
      : []
  for (const f of footers) args.push('--footer', f)
  if (flags['dry-run']) args.push('--dry-run')
  const code = runScript('createCommit.js', args)
  return finalize(id, '提交代码', code)
}

/** post：push → 创建 MR → teambition 留痕。 */
function postCmd(id: string, flags: Record<string, string | string[] | boolean>): number {
  if (!flags['assignee-id']) {
    process.stderr.write('用法: devFlow post <id> --assignee-id <n>\n')
    return EXIT_ERR
  }
  const mrArgs = ['--assignee-id', String(flags['assignee-id']), '--tb-id', id]
  if (flags['dry-run']) mrArgs.push('--dry-run')
  if (runScript('createMr.js', mrArgs) !== EXIT_OK) return finalize(id, '创建MR留痕', EXIT_ERR)
  const tr = runScript('afterMrTrace.js', ['--tb-id', id])
  if (tr !== EXIT_OK) process.stderr.write('[devFlow post] 留痕未全部完成，可重跑 post 补做。\n')
  return finalize(id, '创建MR留痕', EXIT_OK)
}

/** 入口：分发子命令。 */
async function main(): Promise<void> {
  const argv = process.argv.slice(2)
  const sub = argv[0]
  const { positional, flags } = parseArgs(argv.slice(1), ['dry-run'], ['footer'])
  const id = positional[0]
  if (!sub || !id) {
    process.stderr.write(
      '用法: devFlow <init|next|mark|fetch|branch|commit|post> <id> [...]\n' +
        '  init   <id>\n' +
        '  next   <id>\n' +
        '  mark   <id> <step> <pending|doing|done|failed>\n' +
        '  fetch  <id>\n' +
        '  branch <id> [--origin-branch <release-x.y.z>]\n' +
        '  commit <id> --subject <s> [--body <s>] [--footer <s>]...\n' +
        '  post   <id> --assignee-id <n>\n',
    )
    process.exit(EXIT_ERR)
  }
  let code: number
  switch (sub) {
    case 'init':
      code = await initCmd(id)
      break
    case 'next':
      code = nextCmd(id)
      break
    case 'mark':
      code = markCmd(id, positional[1] ?? '', positional[2] ?? '')
      break
    case 'fetch':
      code = await fetchCmd(id)
      break
    case 'branch':
      code = branchCmd(id, flags)
      break
    case 'commit':
      code = commitCmd(id, flags)
      break
    case 'post':
      code = postCmd(id, flags)
      break
    default:
      process.stderr.write(`未知子命令：${sub}\n`)
      code = EXIT_ERR
  }
  process.exit(code)
}

void main()
```

注意：上面 `branchCmd` 用了 `await import('node:fs')`，需把 `branchCmd` 改为 `async function branchCmd`，并在 `main` 的 switch 里 `code = await branchCmd(id, flags)`。

- [ ] **Step 2: 修正 branchCmd 为 async**

把 `branchCmd` 签名改为 `async function branchCmd(...)`，`main` 的 switch 里 `case 'branch': code = await branchCmd(id, flags); break`。

- [ ] **Step 3: 写 devFlow 状态逻辑测试**

创建 `apps/yunqudev/src/utils/devFlow.test.ts`（测 progress 状态机与 devFlow 的步骤映射一致性，不 spawn）：

```typescript
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { STEPS_DEF, STATUS } from './progress'

test('auto 步骤集与 devFlow 子命令一一对应', () => {
  const autoSteps = STEPS_DEF.filter((s) => s.auto).map((s) => s.name)
  assert.deepEqual(autoSteps, ['获取任务详情', '切换分支', '提交代码', '创建MR留痕'])
})

test('智能步骤集由 AI 完成（非 auto）', () => {
  const smartSteps = STEPS_DEF.filter((s) => !s.auto).map((s) => s.name)
  assert.deepEqual(smartSteps, ['分析代码', '编码', '准备提交', '选择评审人'])
})

test('STATUS 枚举完整', () => {
  assert.equal(STATUS.PENDING, 'pending')
  assert.equal(STATUS.DOING, 'doing')
  assert.equal(STATUS.DONE, 'done')
  assert.equal(STATUS.FAILED, 'failed')
})
```

- [ ] **Step 4: 类型检查 + 测试**

```bash
pnpm --filter @yq-workflow/yunqudev typecheck && pnpm --filter @yq-workflow/yunqudev test
```

预期：PASS。

- [ ] **Step 5: 提交**

```bash
git add apps/yunqudev/src/scripts/devFlow.ts apps/yunqudev/src/utils/devFlow.test.ts
git commit -m "feat: devFlow 新增 init/next/mark 子命令 + auto 步骤自带状态更新"
```

---

## Task 5: opencode/plugin.ts（8 个 custom tools）

创建 opencode 宿主层入口：注册 8 个 `yunqudev_*` custom tools，每个 spawn 对应 scripts CLI，返回结构化结果。

**Files:**
- Create: `apps/yunqudev/opencode/plugin.ts`

**Interfaces:**
- Consumes: scripts CLI（devFlow.js / gitlabMergeMembers.js），由 build 拷贝到 `dist/opencode/scripts/`（与 plugin.js 同目录）。
- Produces: opencode plugin 导出 `YunqudevPlugin`，注册 tools：`yunqudev_init` / `yunqudev_next` / `yunqudev_fetch` / `yunqudev_branch` / `yunqudev_commit` / `yunqudev_post` / `yunqudev_mark` / `yunqudev_merge_members`。

- [ ] **Step 1: 创建 plugin.ts**

创建 `apps/yunqudev/opencode/plugin.ts`：

```typescript
/**
 * yunqudev opencode 插件入口：注册 custom tools 包装 devFlow CLI。
 * tools 是跨宿主约定的接口（yunqudev_*），skill 始终调这些工具名。
 * plugin.ts 用 import.meta.url 定位同包 scripts，scripts 随插件分发。
 */
import { type Plugin, tool } from '@opencode-ai/plugin'
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const SCRIPTS = join(__dirname, 'scripts')

/** spawn scripts/ 下 CLI，返回 {stdout, stderr, code}。 */
function run(script: string, args: string[]): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolve) => {
    const child = spawn('node', [join(SCRIPTS, script), ...args], { encoding: 'utf8' })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (d) => (stdout += d))
    child.stderr.on('data', (d) => (stderr += d))
    child.on('close', (code) => resolve({ stdout: stdout.trim(), stderr: stderr.trim(), code: code ?? 1 }))
  })
}

/** 把 spawn 结果序列化为 tool 返回字符串。 */
function fmt(r: { stdout: string; stderr: string; code: number }): string {
  return JSON.stringify({ ok: r.code === 0, code: r.code, stdout: r.stdout, stderr: r.stderr })
}

export const YunqudevPlugin: Plugin = async () => {
  return {
    tool: {
      yunqudev_init: tool({
        description: '初始化开发流程状态机（progress.json，8 步全 pending）。用户开始任务时调用一次。',
        args: { tbId: tool.schema.string() },
        async execute(args) {
          return fmt(await run('devFlow.js', ['init', args.tbId]))
        },
      }),
      yunqudev_next: tool({
        description: '查询当前任务下一个未完成步骤。返回 {step:{name,auto,status}|null}。每次推进前调用。',
        args: { tbId: tool.schema.string() },
        async execute(args) {
          return fmt(await run('devFlow.js', ['next', args.tbId]))
        },
      }),
      yunqudev_fetch: tool({
        description: '拉取 Teambition 任务详情并生成 task.md。auto 步骤，成功自动标记「获取任务详情」done。缺凭证时 code=10。',
        args: { tbId: tool.schema.string() },
        async execute(args) {
          return fmt(await run('devFlow.js', ['fetch', args.tbId]))
        },
      }),
      yunqudev_branch: tool({
        description: '切换开发分支。auto 步骤，成功自动标记「切换分支」done。缺 sprintId 映射时 code=2，需提供 originBranch 重试。',
        args: {
          tbId: tool.schema.string(),
          originBranch: tool.schema.string().optional(),
        },
        async execute(args) {
          const a = ['branch', args.tbId]
          if (args.originBranch) a.push('--origin-branch', args.originBranch)
          return fmt(await run('devFlow.js', a))
        },
      }),
      yunqudev_commit: tool({
        description: '组装规范 commit 并提交（需先 git add 暂存）。auto 步骤，成功自动标记「提交代码」done。subject 不带 emoji/type/ticket 前缀。',
        args: {
          tbId: tool.schema.string(),
          subject: tool.schema.string(),
          body: tool.schema.string().optional(),
          footer: tool.schema.array(tool.schema.string()).optional(),
        },
        async execute(args) {
          const a = ['commit', args.tbId, '--subject', args.subject]
          if (args.body) a.push('--body', args.body)
          for (const f of args.footer ?? []) a.push('--footer', f)
          return fmt(await run('devFlow.js', a))
        },
      }),
      yunqudev_post: tool({
        description: 'push + 创建 GitLab MR + teambition 留痕。auto 步骤，成功自动标记「创建MR留痕」done。需先选好评审人 assigneeId。',
        args: {
          tbId: tool.schema.string(),
          assigneeId: tool.schema.number(),
        },
        async execute(args) {
          return fmt(await run('devFlow.js', ['post', args.tbId, '--assignee-id', String(args.assigneeId)]))
        },
      }),
      yunqudev_mark: tool({
        description: '标记步骤状态。智能步骤（分析代码/编码/准备提交/选择评审人）完成后由 AI 调用标记 done。',
        args: {
          tbId: tool.schema.string(),
          step: tool.schema.string(),
          status: tool.schema.enum('pending', 'doing', 'done', 'failed'),
        },
        async execute(args) {
          return fmt(await run('devFlow.js', ['mark', args.tbId, args.step, args.status]))
        },
      }),
      yunqudev_merge_members: tool({
        description: '获取当前 GitLab 项目有合并权限的成员列表（含 id/name/username），用于选择 MR 评审人。',
        args: { tbId: tool.schema.string() },
        async execute(args) {
          return fmt(await run('gitlabMergeMembers.js', []))
        },
      }),
    },
  }
}
```

- [ ] **Step 2: 安装 @opencode-ai/plugin**

```bash
pnpm install
```

预期：`@opencode-ai/plugin` 装入 `apps/yunqudev/node_modules`。若包不存在（npm 未发布），改为在 `apps/yunqudev/src/types/opencode-plugin.d.ts` 写最小类型 shim（见 Step 3）。

- [ ] **Step 3: （仅当 Step 2 失败）类型 shim 兜底**

若 `@opencode-ai/plugin` 不在 npm，创建 `apps/yunqudev/opencode/plugin-types.d.ts`：

```typescript
declare module '@opencode-ai/plugin' {
  export interface PluginContext {
    project?: unknown
    directory?: string
    worktree?: string
    client?: unknown
  }
  export interface ToolDef {
    description: string
    args: Record<string, unknown>
    execute: (args: Record<string, unknown>, ctx: PluginContext) => Promise<string>
  }
  export type Plugin = (ctx: PluginContext) => Promise<{ tool?: Record<string, ToolDef> }>
  export const tool: (def: ToolDef) => ToolDef
  export namespace tool {
    namespace schema {
      export const string: () => import('zod').ZodString
      export const number: () => import('zod').ZodNumber
      export const array: <T>(t: T) => import('zod').ZodArray<unknown>
      export const enum: (...vals: string[]) => import('zod').ZodEnum<unknown>
    }
  }
}
```

并把 plugin.ts 的 import 改为 `import type { Plugin } from '../src/types/opencode-plugin'`（相对路径），删除 `@opencode-ai/plugin` 依赖。运行时由 opencode 宿主注入。

- [ ] **Step 4: 类型检查**

```bash
pnpm --filter @yq-workflow/yunqudev typecheck
```

预期：PASS。（注意：tsconfig 需包含 `opencode/` 目录，见 Task 7 的 tsconfig 检查。）

- [ ] **Step 5: 提交**

```bash
git add apps/yunqudev/opencode/plugin.ts apps/yunqudev/package.json
git commit -m "feat: 新增 opencode plugin.ts(8 个 yunqudev_* custom tools)"
```

---

## Task 6: skills/yunqudev/SKILL.md

编写跨宿主统一的 skill，承载全部流程决策智能。基于原 `skills/start/SKILL.md` 改写，去掉所有 Claude Code 专有元素。

**Files:**
- Create: `apps/yunqudev/skills/yunqudev/SKILL.md`

- [ ] **Step 1: 创建 SKILL.md**

创建 `apps/yunqudev/skills/yunqudev/SKILL.md`：

````markdown
---
name: yunqudev
description: 根据 Teambition 任务推进完整开发流程——拉任务/切分支/分析编码/提交/提MR/回写 Teambition。用户说"开始任务 <tb-id>"/"开发 <tb-id>"时加载。
---

## 何时使用

用户说「开始任务 <tb-id>」「开发 <tb-id>」「做 <tb-id>」时加载本 skill。tb-id 是 Teambition 任务短编号（形如 `LTNQ-19995`）。

## 状态机（单一真相源）

流程由 `<项目根>/.yunqudev/workflow/<tbId>/progress.json` 驱动，共 8 步。每次操作前调 `yunqudev_next` 取下一个未完成步骤。

**循环：** `yunqudev_next` → 取到步骤 → auto 步调对应工具 / 智能步亲自做后调 `yunqudev_mark` → 回循环，直到 next 返回 null。

## 操作原语（工具名是跨宿主约定）

| 工具 | 用途 | 类型 |
|------|------|------|
| `yunqudev_init` | 初始化状态机 | 启动 |
| `yunqudev_next` | 查询下一步 | 查询 |
| `yunqudev_fetch` | 拉任务详情 → task.md | auto |
| `yunqudev_branch` | 切换开发分支 | auto |
| `yunqudev_commit` | 组装规范 commit 并提交（需先 git add） | auto |
| `yunqudev_post` | push + 建 MR + 回写 Teambition | auto |
| `yunqudev_mark` | 标记智能步完成 | 状态 |
| `yunqudev_merge_members` | 取 GitLab 可评审成员 | 查询 |

auto 步骤的工具**成功后自动标记 done**，无需手动 mark。

## 启动

1. 调 `yunqudev_init(tbId)` 初始化状态机。
2. 调 `yunqudev_fetch(tbId)` 拉任务（auto，成功自动标记「获取任务详情」）。
3. 读 `<项目根>/.yunqudev/workflow/<tbId>/task.md` 理解需求。

## 8 步详解

### 1 获取任务详情（auto）
调 `yunqudev_fetch`。成功后 task.md 已生成。**失败 code=10** = 缺凭证 → 对话向用户索取，写入 `~/.yq-workflow/secrets.json`（结构见末尾），重试。

### 2 切换分支（auto）
调 `yunqudev_branch`。**失败 code=2** = 缺 sprintId 映射 → 询问用户 `originBranch`（形如 `release-5.9.1`），带 `originBranch` 参数重试 `yunqudev_branch`。

### 3 分析代码（智能）
读 task.md 理解需求，探索代码、列实现计划。若任务为缺陷（task.json 的 `sfcName` 为「缺陷」），把「缺陷原因 + 修复方案」写入 `.yunqudev/workflow/<tbId>/defect.md`（两段：`**缺陷原因**` / `**修复方案**`，面向产品测试，无代码细节、无标题）。完成后 `yunqudev_mark(tbId, "分析代码", "done")`。

### 4 编码（智能）
编码实现。完成后 `yunqudev_mark(tbId, "编码", "done")`。

### 5 准备提交（智能）
`git diff` 理解改动 → 生成 commit message（**subject 只写改动描述，如「产品授权页面优化」——不带 emoji/type/ticket 前缀，`✨ feature: LTNQ-xxx` 由工具自动补**；body 分点描述）→ `git add` 暂存本次相关文件 → code review（派子代理做 code review，非交互只出结论，P0/P1 暂停等确认）→ `yunqudev_mark(tbId, "准备提交", "done")`。

### 6 提交代码（auto）
调 `yunqudev_commit(tbId, {subject, body?, footer?})`。工具自动组装规范 commit-msg 并提交。

### 7 选择评审人（智能）
调 `yunqudev_merge_members(tbId)` 取成员列表 → 询问用户选一位 → `yunqudev_mark(tbId, "选择评审人", "done")`。

### 8 创建MR留痕（auto）
调 `yunqudev_post(tbId, {assigneeId})`。push + 建 MR + 回写 Teambition（评论 MR / 更新缺陷原因 / 改状态为阻塞）。

## 关卡（不自动合并）

- **编码完成后**（进入「准备提交」前）：询问用户是否提交。否 → 继续「编码」（支持原子提交多次）。
- **提交代码完成后**（进入「选择评审人」前）：询问用户是否提 MR。否 → 回「编码」继续。

## code review

「准备提交」阶段派子代理做 code review（非交互，P0/P1 暂停等确认）。具体派发机制由宿主决定（opencode 下用 task subagent）。

## 错误处理

- **fetch code=10**：缺凭证 → 对话索取写入 `~/.yq-workflow/secrets.json`，重试。
- **branch code=2**：缺 sprintId 映射 → 问 originBranch 重试。
- **commit/post 失败**：通常是缺前置数据（如未 git add、未选 assigneeId），查 progress.json 定位。
- **留痕部分失败**：`yunqudev_post` 内部幂等可重跑补做。

## 终止

所有步骤 done → 流程完成，向用户汇报分支 / commit / MR 情况。

## 凭证文件结构（~/.yq-workflow/secrets.json）

```json
{
  "teambition": { "APP_ID": "", "APP_SECRET": "", "ORG_ID": "", "OPERATOR_ID": "" },
  "gitlab": { "API_BASE": "http://10.0.0.110/api/v4", "TOKEN": "" }
}
```
````

- [ ] **Step 2: 提交**

```bash
git add apps/yunqudev/skills/yunqudev/SKILL.md
git commit -m "feat: 新增 yunqudev skill(跨宿主统一流程指引)"
```

---

## Task 7: build.ts --target 重构

重构构建脚本：scripts 多入口打包（宿主无关）；`--target opencode`（默认）额外打包 plugin.ts + 拷贝 skill + scripts 到 `dist/opencode/`。

**Files:**
- Modify: `apps/yunqudev/scripts/build.ts`
- Modify: `apps/yunqudev/tsconfig.json`（确保包含 opencode/）
- Modify: `apps/yunqudev/src/scripts/checkConfig.ts`（删除 hook 模式）

**Interfaces:**
- Produces:
  - `dist/scripts/` — 宿主无关 CLI（所有 target 共用）。
  - `dist/opencode/plugin.js` — opencode 插件入口（`@opencode-ai/plugin` external）。
  - `dist/opencode/scripts/` — 拷贝自 `dist/scripts/`。
  - `dist/opencode/.agents/skills/yunqudev/SKILL.md` — 拷贝自顶层 `skills/`。
  - `dist/opencode/package.json` — `{ type: "module" }`。

- [ ] **Step 1: 简化 checkConfig.ts**

删除 `apps/yunqudev/src/scripts/checkConfig.ts` 的 hook 模式（`hookMode` 函数 + `--hook` 分支 + `Plugin` 相关输出），只保留 manual 模式与 `evaluateConfig`/`buildGuidance` 导出（devFlow fetch 仍用）。把文件末尾改为：

```typescript
const entry = process.argv[1]
const isMain = typeof entry === 'string' && import.meta.url === pathToFileURL(entry).href
if (isMain) {
  manualMode()
}

export { evaluateConfig, buildGuidance }
```

删除顶部的 `PLUGIN_ROOT` 常量与 `dirname` import（若无其它引用）。

- [ ] **Step 2: 重写 build.ts**

把 `apps/yunqudev/scripts/build.ts` 完整替换为：

```typescript
#!/usr/bin/env node
/**
 * build — 一份源码，多宿主编译产物。
 *
 * scripts（宿主无关）：esbuild 多入口打包 src/{scripts,utils}/.ts，内联 @yq-workflow 包
 *   与 turndown/linkedom，输出 dist/scripts/。
 *
 * --target opencode（默认）：额外打包 opencode/plugin.ts → dist/opencode/plugin.js
 *   （@opencode-ai/plugin 标记 external）；拷贝 dist/scripts/ → dist/opencode/scripts/；
 *   拷贝顶层 skills/ → dist/opencode/.agents/skills/；生成 dist/opencode/package.json。
 */
import { build, type BuildOptions } from 'esbuild'
import { cpSync, readdirSync, rmSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = join(__dirname, '..')
const DIST = join(ROOT, 'dist')
const target = (process.argv.find((a) => a.startsWith('--target='))?.slice(9) ??
  process.argv[process.argv.indexOf('--target') + 1] ??
  'opencode') as 'opencode' | 'codex' | 'scripts'

// 0. 清空 dist/scripts（保留其它）
rmSync(join(DIST, 'scripts'), { recursive: true, force: true })

/** 收集 src/<sub> 下的入口（排除 test 文件）。 */
const collect = (sub: string): string[] =>
  readdirSync(join(ROOT, 'src', sub))
    .filter((f) => /\.ts$/.test(f) && !f.includes('.test.'))
    .map((f) => join(ROOT, 'src', sub, f))

// 1. rtfToMarkdown 单独 bundle（内联 turndown/linkedom）
const rtfToMarkdownOptions: BuildOptions = {
  entryPoints: [join(ROOT, 'src', 'utils', 'rtfToMarkdown.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node18',
  outfile: join(DIST, 'scripts', 'utils', 'rtfToMarkdown.js'),
  banner: { js: '// esbuild 生成(内联 turndown/linkedom)。改 src/ 后跑 pnpm build。' },
  logLevel: 'info',
}
await build(rtfToMarkdownOptions)

// 2. 其余多入口(scripts/hooks/utils 的 .ts,内联 @yq-workflow 包)
const entryPoints = [
  ...collect('scripts'),
  ...collect('utils').filter((f) => !f.endsWith('rtfToMarkdown.ts')),
]
const multiEntryOptions: BuildOptions = {
  entryPoints,
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node18',
  outbase: join(ROOT, 'src'),
  outdir: join(DIST, 'scripts'),
  logLevel: 'info',
}
await build(multiEntryOptions)

if (target === 'scripts') process.exit(0)

// 3. target 专属产物
if (target === 'opencode') {
  rmSync(join(DIST, 'opencode'), { recursive: true, force: true })
  mkdirSync(join(DIST, 'opencode'), { recursive: true })

  // 3a. 打包 plugin.ts（@opencode-ai/plugin external）
  const pluginOptions: BuildOptions = {
    entryPoints: [join(ROOT, 'opencode', 'plugin.ts')],
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node18',
    outfile: join(DIST, 'opencode', 'plugin.js'),
    external: ['@opencode-ai/plugin'],
    logLevel: 'info',
  }
  await build(pluginOptions)

  // 3b. 拷贝 scripts
  cpSync(join(DIST, 'scripts'), join(DIST, 'opencode', 'scripts'), { recursive: true })

  // 3c. 拷贝 assets（sprintId2branch.md 等，createBranch 依赖）
  if (existsSync(join(ROOT, 'assets'))) {
    cpSync(join(ROOT, 'assets'), join(DIST, 'opencode', 'assets'), { recursive: true })
  }

  // 3d. 拷贝 skill → .agents/skills/（跨宿主 agent-compatible 路径）
  cpSync(join(ROOT, 'skills'), join(DIST, 'opencode', '.agents', 'skills'), { recursive: true })

  // 3e. 生成 package.json
  writeFileSync(join(DIST, 'opencode', 'package.json'), JSON.stringify({ type: 'module' }, null, 2) + '\n')
}

console.log(`✓ build complete (target=${target})`)
```

- [ ] **Step 3: 更新 tsconfig.json 包含 opencode/**

读 `apps/yunqudev/tsconfig.json`，把 `include` 改为包含 `opencode` 与 `scripts`：

```jsonc
{
  // ... 原有 compilerOptions
  "include": ["src/**/*", "opencode/**/*", "scripts/**/*"]
}
```

（若用 `extends` 根 `tsconfig.base.json`，保留 extends，只改 include。）

- [ ] **Step 4: 构建**

```bash
pnpm --filter @yq-workflow/yunqudev build
```

预期：`dist/scripts/` 与 `dist/opencode/{plugin.js, scripts/, .agents/skills/, package.json}` 生成，无报错。

- [ ] **Step 5: 验证产物结构**

```bash
ls dist/opencode && echo "---" && ls dist/opencode/.agents/skills/yunqudev
```

预期：`plugin.js  scripts/  .agents/  package.json`（及 assets/ 若存在）；skill 下有 `SKILL.md`。

- [ ] **Step 6: 提交**

```bash
git add apps/yunqudev/scripts/build.ts apps/yunqudev/tsconfig.json apps/yunqudev/src/scripts/checkConfig.ts apps/yunqudev/dist
git commit -m "feat: build.ts 支持 --target opencode,产物含 plugin.js+skill+scripts"
```

---

## Task 8: 根文档与 README

更新根 `AGENTS.md`、`CLAUDE.md`，重写 `apps/yunqudev/README.md`。

**Files:**
- Modify: `AGENTS.md`
- Modify: `CLAUDE.md`
- Rewrite: `apps/yunqudev/README.md`

- [ ] **Step 1: 更新 AGENTS.md**

把 `AGENTS.md` 中：
- 「apps/plugin — Claude Code 插件」→「apps/yunqudev — opencode 插件（plugin.ts + skill + scripts）」
- 「apps/webhook」描述保持。
- `pnpm build` 含义「构建 plugin + webhook」→「构建 yunqudev + webhook」。
- 凭证配置段：`~/.yq-workflow/secrets.json` 不变；删除任何 `${CLAUDE_PLUGIN_ROOT}` 引用。
- 「插件 `dist/` 需提交」表述保留，路径改 `apps/yunqudev/dist`。

- [ ] **Step 2: 更新 CLAUDE.md**

把 `CLAUDE.md` 中：
- 目录树 `apps/plugin/` → `apps/yunqudev/`，注释「Claude Code 插件」→「opencode 插件」。
- 构建产物规则段：`plugin dist/` → `yunqudev dist/`。
- 「Claude Code 插件」字样全部去掉。

- [ ] **Step 3: 重写 README.md**

把 `apps/yunqudev/README.md` 完整替换为：

```markdown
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
```

- [ ] **Step 4: 提交**

```bash
git add AGENTS.md CLAUDE.md apps/yunqudev/README.md
git commit -m "docs: 更新根文档与 README 为 opencode 插件形态"
```

---

## Task 9: 全量验证

跑 `pnpm verify`（全包）确保构建、类型、测试、lint 全过，dist 未过期。

- [ ] **Step 1: 全包类型检查**

```bash
pnpm typecheck
```

预期：PASS（含 yunqudev、webhook、teambition、gitlab）。

- [ ] **Step 2: 全包测试**

```bash
pnpm test
```

预期：PASS。

- [ ] **Step 3: 全包构建 + dist 校验**

```bash
pnpm --filter @yq-workflow/yunqudev verify
```

预期：build 成功 + `git diff --exit-code apps/yunqudev/dist` 无差异（dist 已提交）+ typecheck + test 全过。

- [ ] **Step 4: lint + format**

```bash
pnpm lint && pnpm format
```

预期：PASS（无 lint 错误；format 若有改动则提交）。

- [ ] **Step 5: 修复后重提（若有）**

```bash
git add -A && git commit -m "chore: verify 通过(format/lint 修复)"
```

（若无改动则跳过。）

---

## Self-Review 笔记

**Spec 覆盖检查：**
- §3.1 产物目录 → Task 1 ✓
- §3.2 plugin.ts+tools+skill+scripts 四层 → Task 5/6/4/3 ✓
- §3.3 8 个 tools → Task 5 ✓
- §3.4 devFlow init/next/mark + auto 状态 → Task 4 ✓
- §3.5 流程编排 → Task 6 (SKILL.md) ✓
- §3.6 code review 宿主中立 → Task 6 ✓
- §4 状态与路径 → Task 2/3 ✓
- §5 构建系统 --target → Task 7 ✓
- §6 分发与安装 → Task 8 (README) ✓
- §7 凭证 → Task 4 (fetch 门禁) + Task 8 (README) ✓
- §8 触发 → Task 6 (SKILL.md description) ✓
- §9 测试 → Task 2/4 ✓
- §10 迁移影响（包名/目录/文档）→ Task 1/8 ✓
- §11 非目标 — 无需任务（明确不做）✓

**类型一致性：** `yunqudev_*` tool 名在 plugin.ts (Task 5) 与 SKILL.md (Task 6) 一致；devFlow 子命令在 devFlow.ts (Task 4) 与 plugin.ts (Task 5) 一致；`resolveWorkflowRoot`/`resolveCacheDir` 签名在 Task 2 定义、Task 3/4 消费一致。

**占位符扫描：** 无 TBD/TODO；所有代码步骤含完整代码。
