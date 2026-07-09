# make lint before commit — 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 yunqudev 流程"准备提交"步骤最开头,自动检测项目根 Makefile + lint target,有则跑 `make lint`,失败阻断后续 commit。

**Architecture:** 新建纯函数 util `runLint(projectRoot)`(检测三态 + 按需执行 make lint,返回结构化结果)+ 薄 CLI script `runLint.ts`(调 util,失败退出非 0)+ 注册 `yunqudev_lint` 工具 + 改 SKILL.md 把 lint 放"准备提交"最前。TDD。

**Tech Stack:** TypeScript(ESM)、node:test、esbuild(自动收集 scripts/*.ts,无需改 build.ts)。

## Global Constraints

- **检测三态**(逐级判定,返回 `LintResult`):
  1. 项目根无 `Makefile` 文件 → `{ ran: false, reason: 'no-makefile' }`,退出 0
  2. 有 Makefile 但无 lint target(`make -n lint` 非 0)→ `{ ran: false, reason: 'no-lint-target' }`,退出 0
  3. 有 lint target → 跑 `make lint`,成功 `{ ran: true, passed: true }` 退出 0;失败 `{ ran: true, passed: false, code }` **退出非 0**
- **lint target 检测**用 `make -n lint`(dry-run,不实际执行),退出 0 = 存在。cwd = 传入的 projectRoot。
- **make lint 执行**用 `spawnSync('make', ['lint'], { cwd: projectRoot, stdio: 'inherit' })`,输出直接到终端。
- **纯函数 util**:`runLint(projectRoot: string)`,不读 process.cwd(),由 script 层传 `resolveProjectRoot()`。
- **不自动修复**、**不缓存**、**只认 make lint**(不支持自定义命令)。
- **不改 createCommit.js**——lint 是它之前的独立步骤。
- 源码全 `.ts`(ESM),函数签名写 JSDoc。测试用 `node:test` + `node:assert/strict` + tmpdir。
- **SKILL.md 改动**:lint 放"准备提交"步**最开头**(git add/code review 之前);失败回"编码"修复;并在"错误处理"加一条。
- **plugin.ts 工具名** `yunqudev_lint`,`args: {}`,`execute` 调 `run('runLint.js', [])`。

---

## 文件结构

| 文件 | 责任 | 改动 |
| --- | --- | --- |
| `apps/yunqudev/src/utils/runLint.ts` | 纯函数:检测 Makefile → `make -n lint` 探测 target → `make lint` 执行,返回 `LintResult` | 新建 |
| `apps/yunqudev/src/utils/runLint.test.ts` | 单元测试:三态检测 + 执行成功/失败 | 新建 |
| `apps/yunqudev/src/scripts/runLint.ts` | CLI 入口:调 util(传 `resolveProjectRoot()`),失败退出非 0,stdout 打印 JSON 结果 | 新建 |
| `apps/yunqudev/opencode/plugin.ts` | 注册 `yunqudev_lint` 工具 | 改 |
| `apps/yunqudev/skills/yunqudev/SKILL.md` | "准备提交"步最前加 lint;错误处理加一条 | 改 |

**无需改 build.ts**:`collect('scripts')`(build.ts:48-49)自动收集 `src/scripts/*.ts`,新脚本自动被打包。

---

### Task 1: runLint 纯函数 + 测试(TDD)

**Files:**
- Create: `apps/yunqudev/src/utils/runLint.ts`
- Test: `apps/yunqudev/src/utils/runLint.test.ts`

**Interfaces:**
- Consumes: 无(纯函数,projectRoot 由参数传入)
- Produces: `export function runLint(projectRoot: string): LintResult`、`export interface LintResult`。Task 2 的 script 调用此函数。

- [ ] **Step 1: 写失败测试(三态 + 执行成功/失败,共 4 个 case)**

创建 `apps/yunqudev/src/utils/runLint.test.ts`,完整内容:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runLint } from './runLint'

/** 创建临时项目根目录,返回路径。 */
function tmpRoot(): string {
  return mkdtempSync(join(tmpdir(), 'runlint-'))
}

test('无 Makefile → ran:false, reason:no-makefile', () => {
  const root = tmpRoot()
  const r = runLint(root)
  assert.equal(r.ran, false)
  assert.equal(r.reason, 'no-makefile')
  rmSync(root, { recursive: true })
})

test('有 Makefile 无 lint target → ran:false, reason:no-lint-target', () => {
  const root = tmpRoot()
  writeFileSync(join(root, 'Makefile'), 'all:\n\techo hi\n')
  const r = runLint(root)
  assert.equal(r.ran, false)
  assert.equal(r.reason, 'no-lint-target')
  rmSync(root, { recursive: true })
})

test('有 Makefile 有 lint target 且通过 → ran:true, passed:true', () => {
  const root = tmpRoot()
  // lint target 用 true(退出 0)
  writeFileSync(join(root, 'Makefile'), 'lint:\n\ttrue\n')
  const r = runLint(root)
  assert.equal(r.ran, true)
  assert.equal(r.passed, true)
  rmSync(root, { recursive: true })
})

test('有 Makefile 有 lint target 且失败 → ran:true, passed:false, code 非 0', () => {
  const root = tmpRoot()
  // lint target 用 false(退出 1)
  writeFileSync(join(root, 'Makefile'), 'lint:\n\tfalse\n')
  const r = runLint(root)
  assert.equal(r.ran, true)
  assert.equal(r.passed, false)
  assert.notEqual(r.code, 0)
  assert.ok(r.code !== undefined)
  rmSync(root, { recursive: true })
})
```

- [ ] **Step 2: 跑测试确认失败**

```bash
pnpm --filter @yq-workflow/yunqudev test
```

预期:4 个 `runLint` 测试全 FAIL(报错 `Cannot find module './runLint'`)。其他现有测试仍通过。

- [ ] **Step 3: 写最小实现让测试通过**

创建 `apps/yunqudev/src/utils/runLint.ts`,完整内容:

```ts
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

export interface LintResult {
  /** 是否实际执行了 make lint(无 Makefile / 无 lint target 时为 false) */
  ran: boolean
  /** lint 是否通过(ran=true 时有意义) */
  passed?: boolean
  /** 未执行的原因(ran=false 时有意义) */
  reason?: 'no-makefile' | 'no-lint-target'
  /** make lint 的退出码(passed=false 时有意义) */
  code?: number
}

/**
 * 检测项目根 Makefile + lint target,按需执行 make lint。
 * 三态:无 Makefile / 有 Makefile 无 lint target → 跳过;有 lint target → 执行。
 * @param projectRoot 项目根绝对路径(含 Makefile 的目录)
 * @returns 结构化结果(纯函数,除 make 执行外无副作用)
 */
export function runLint(projectRoot: string): LintResult {
  if (!existsSync(join(projectRoot, 'Makefile'))) {
    return { ran: false, reason: 'no-makefile' }
  }

  // make -n lint:dry-run 探测 target 是否可解析。退出 0 = 存在。
  const probe = spawnSync('make', ['-n', 'lint'], {
    cwd: projectRoot,
    encoding: 'utf8',
  })
  if (probe.status !== 0) {
    return { ran: false, reason: 'no-lint-target' }
  }

  // 执行 make lint,stdio 继承到终端
  const r = spawnSync('make', ['lint'], {
    cwd: projectRoot,
    stdio: 'inherit',
  })
  const code = r.status ?? 1
  return { ran: true, passed: code === 0, ...(code !== 0 ? { code } : {}) }
}
```

- [ ] **Step 4: 跑测试确认通过**

```bash
pnpm --filter @yq-workflow/yunqudev test
```

预期:全部通过(原有 23 + 新增 4 = 27)。

- [ ] **Step 5: 提交**

```bash
git add apps/yunqudev/src/utils/runLint.ts apps/yunqudev/src/utils/runLint.test.ts
git commit -m "feat(yunqudev): runLint 纯函数 — 检测 Makefile + lint target 并执行 make lint

三态:无 Makefile/无 lint target 跳过,有则跑 make lint,失败返回 code。"
```

---

### Task 2: runLint CLI script

**Files:**
- Create: `apps/yunqudev/src/scripts/runLint.ts`

**Interfaces:**
- Consumes: `runLint(projectRoot)` from `../utils/runLint`、`resolveProjectRoot()` from `../utils/projectRoot`
- Produces: 可执行的 `runLint.js`(经 esbuild 打包),stdout 打印 JSON 结果,失败退出非 0。Task 3 的 plugin 工具 spawn 此脚本。

- [ ] **Step 1: 创建 CLI 脚本**

创建 `apps/yunqudev/src/scripts/runLint.ts`,完整内容(参照现有 `getGitlabProjectId.ts` 薄壳模式):

```ts
#!/usr/bin/env node
// 提交前 lint 检查:项目根有 Makefile + lint target 时跑 make lint,失败阻断。
// 无 Makefile 或无 lint target 时静默跳过(退出 0)。stdout 打印 JSON 结果供工具消费。
import { runLint } from '../utils/runLint'
import { resolveProjectRoot } from '../utils/projectRoot'

const projectRoot = resolveProjectRoot()
const result = runLint(projectRoot)

// 过程信息 + 结果走 stderr,纯 JSON 结果走 stdout(与 gitlabMergeMembers 模式一致)
if (!result.ran) {
  console.error(`[runLint] 跳过:${result.reason}`)
} else if (result.passed) {
  console.error('[runLint] make lint 通过')
} else {
  console.error(`[runLint] make lint 失败(exit ${result.code})`)
}

console.log(JSON.stringify(result))

// 失败(lint 未通过)退出非 0,阻断后续 commit
if (result.ran && !result.passed) {
  process.exit(1)
}
```

- [ ] **Step 2: 验证脚本能跑(三种场景)**

场景 A — 无 Makefile(本仓库根无 Makefile,应跳过):

```bash
node --import tsx apps/yunqudev/src/scripts/runLint.ts
```

预期:stderr `[runLint] 跳过:no-makefile`,stdout `{"ran":false,"reason":"no-makefile"}`,退出 0。

场景 B — 有 Makefile 有 lint target(临时造一个,用 printf 确保 recipe 行是 tab):

```bash
TMPDIR=$(mktemp -d) && printf 'lint:\n\ttrue\n' > "$TMPDIR/Makefile" && cd "$TMPDIR" && node --import tsx /Users/admin/yunqu/yq-workflow/apps/yunqudev/src/scripts/runLint.ts; echo "exit=$?"; rm -rf "$TMPDIR"
```

预期:stderr `[runLint] make lint 通过`,stdout `{"ran":true,"passed":true}`,exit=0。

场景 C — lint 失败:

```bash
TMPDIR=$(mktemp -d) && printf 'lint:\n\tfalse\n' > "$TMPDIR/Makefile" && cd "$TMPDIR" && node --import tsx /Users/admin/yunqu/yq-workflow/apps/yunqudev/src/scripts/runLint.ts; echo "exit=$?"; rm -rf "$TMPDIR"
```

预期:stderr `[runLint] make lint 失败(exit 1)`,stdout `{"ran":true,"passed":false,"code":1}`,exit=1。

三个场景全中则脚本正确。

- [ ] **Step 3: 提交**

```bash
git add apps/yunqudev/src/scripts/runLint.ts
git commit -m "feat(yunqudev): runLint CLI 脚本 — 调用纯函数,失败退出非 0"
```

---

### Task 3: 注册 yunqudev_lint 工具 + 改 SKILL.md

**Files:**
- Modify: `apps/yunqudev/opencode/plugin.ts`(在 `yunqudev_merge_members` 工具附近加 `yunqudev_lint`)
- Modify: `apps/yunqudev/skills/yunqudev/SKILL.md`(准备提交步最前 + 错误处理 + 操作原语表)

**Interfaces:**
- Consumes: Task 2 的 `runLint.js` 脚本(经 plugin.ts 的 `run()` spawn)
- Produces: 用户可调的 `yunqudev_lint` 工具 + AI 按新流程在准备提交最前调用它

- [ ] **Step 1: plugin.ts 注册 yunqudev_lint 工具**

在 `yunqudev_merge_members` 工具**之前**插入(保持工具按流程顺序排列)。用 Edit 工具:

`oldString`(定位 `yunqudev_merge_members` 开头,唯一):
```ts
      yunqudev_merge_members: tool({
        description:
          '获取当前 GitLab 项目有合并权限的成员列表（含 id/name/username），用于选择 MR 评审人。',
```

`newString`:
```ts
      yunqudev_lint: tool({
        description:
          '提交前检查：若项目根 Makefile 含 lint target，跑 make lint；失败（code≠0）则阻断 commit。无 Makefile 或无 lint target 时静默跳过。',
        args: {},
        async execute() {
          return fmt(await run('runLint.js', []))
        },
      }),
      yunqudev_merge_members: tool({
        description:
          '获取当前 GitLab 项目有合并权限的成员列表（含 id/name/username），用于选择 MR 评审人。',
```

- [ ] **Step 2: 验证 plugin.ts 改动**

用 Read 读 plugin.ts,确认 `yunqudev_lint` 出现在 `yunqudev_merge_members` 之前,且 `args: {}`、`execute` 调 `run('runLint.js', [])`。工具数量从 10 变 11。

- [ ] **Step 3: SKILL.md 操作原语表加 yunqudev_lint**

现有操作原语表(第 45-56 行)在 `yunqudev_post` 与 `yunqudev_mark` 之间插入一行。用 Edit:

`oldString`(定位,唯一):
```
| `yunqudev_post`          | push + 建 MR + 回写 Teambition         | auto |
| `yunqudev_mark`          | 标记智能步完成                         | 状态 |
```

`newString`:
```
| `yunqudev_post`          | push + 建 MR + 回写 Teambition         | auto |
| `yunqudev_lint`          | 提交前跑 make lint（无则跳过）         | 检查 |
| `yunqudev_mark`          | 标记智能步完成                         | 状态 |
```

- [ ] **Step 4: SKILL.md "准备提交"步最前加 lint**

现有"准备提交"步(第 90-94 行)。用 Edit:

`oldString`(定位整段,唯一):
```
### 5 准备提交（智能）

**开始前** `yunqudev_mark(tbId, "准备提交", "doing")` 并用 `todowrite` 把第 5 条 todo（准备提交）同步为 `in_progress`。

`git diff` 理解改动 → 生成 commit message（**subject 只写改动描述，如「产品授权页面优化」——不带 emoji/type/ticket 前缀，`✨ feature: LTNQ-xxx` 由工具自动补**；body 分点描述）→ `git add` 暂存本次相关文件 → code review（派子代理做 code review，非交互只出结论，P0/P1 暂停等确认）→ `yunqudev_mark(tbId, "准备提交", "done")`，再用 `todowrite` 把第 5 条 todo 同步为 `completed`。
```

`newString`:
```
### 5 准备提交（智能）

**开始前** `yunqudev_mark(tbId, "准备提交", "doing")` 并用 `todowrite` 把第 5 条 todo（准备提交）同步为 `in_progress`。

**第一步先调 `yunqudev_lint`**：项目根有 Makefile 且含 lint target 时会跑 `make lint`，无 Makefile / 无 lint target 则静默跳过。**lint 失败（code≠0）** → 回到「编码」步修复 lint 错误，修完重新进入「准备提交」（lint 会重跑），不要继续后续 git add / code review。

通过 lint 后：`git diff` 理解改动 → 生成 commit message（**subject 只写改动描述，如「产品授权页面优化」——不带 emoji/type/ticket 前缀，`✨ feature: LTNQ-xxx` 由工具自动补**；body 分点描述）→ `git add` 暂存本次相关文件 → code review（派子代理做 code review，非交互只出结论，P0/P1 暂停等确认）→ `yunqudev_mark(tbId, "准备提交", "done")`，再用 `todowrite` 把第 5 条 todo 同步为 `completed`。
```

- [ ] **Step 5: SKILL.md 错误处理章节加一条**

现有"错误处理"章节(第 120-123 行)。用 Edit 在 `branch code=2` 条目后插入:

`oldString`(定位,唯一):
```
- **branch code=2**：缺 sprintId 映射 → 问 originBranch 重试。
```

`newString`:
```
- **branch code=2**：缺 sprintId 映射 → 问 originBranch 重试。
- **yunqudev_lint 失败（code≠0）**：make lint 未通过 → 回「编码」步修复 lint 错误，修完重进「准备提交」（lint 会重跑）。
```

- [ ] **Step 6: 通读 SKILL.md 改动**

用 Read 读 SKILL.md,确认:
1. 操作原语表含 `yunqudev_lint` 行(类型"检查")。
2. "准备提交"步第一步是 `yunqudev_lint`,lint 失败回编码。
3. 错误处理含 yunqudev_lint 失败条目。
4. 全角标点一致,无半角混入。

任一项不符,用 Edit 修正后重读。

- [ ] **Step 7: 构建 + 类型检查 + 测试 + lint + 格式化(完整 verify)**

```bash
pnpm verify
```

预期:build 成功(新脚本自动打包)、typecheck 通过、测试 27/27 通过、lint 通过、format 通过。

额外确认 dist 里 runLint.js 被打包:

```bash
ls apps/yunqudev/dist/opencode/scripts/runLint.js
```

预期:文件存在。

```bash
grep -c "yunqudev_lint" apps/yunqudev/dist/opencode/.opencode/plugins/yunqudev-plugin.js
```

预期:`1` 或以上(工具被 bundle 进 plugin.js)。

- [ ] **Step 8: 提交**

```bash
git add apps/yunqudev/opencode/plugin.ts apps/yunqudev/skills/yunqudev/SKILL.md
git commit -m "feat(yunqudev): 注册 yunqudev_lint 工具 + SKILL.md 准备提交步最前跑 make lint

lint 失败(code≠0)阻断 commit,回编码步修复。无 Makefile/lint target 静默跳过。"
```

---

## 验证矩阵(对应 spec 验证标准)

| spec 验证点 | 本计划覆盖步骤 |
| --- | --- |
| 无 Makefile → ran:false, reason:no-makefile | Task 1 Step 1 测试 case 1 + Task 2 Step 2 场景 A |
| 有 Makefile 无 lint target → reason:no-lint-target | Task 1 Step 1 测试 case 2 |
| 有 lint target 且通过 → ran:true, passed:true | Task 1 Step 1 测试 case 3 + Task 2 Step 2 场景 B |
| lint 失败 → 工具 ok:false,退出非 0 | Task 1 Step 1 测试 case 4 + Task 2 Step 2 场景 C |
| 单元测试覆盖三态 + 执行 | Task 1(4 个 case) |
| lint 放准备提交最前 | Task 3 Step 4 |
| 错误处理条目 | Task 3 Step 5 |
