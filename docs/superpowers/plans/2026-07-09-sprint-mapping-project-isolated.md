# sprintId 映射表项目隔离 + 智能 originBranch 推荐 — 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** sprintId→originBranch 映射表迁移到项目级 `.yunqudev/cache/`(不入 git、按项目隔离),缺映射时(code=2)查迭代名 + 智能匹配远程 release 分支给出推荐,强制询问用户。

**Architecture:** 新增 `searchSprint` API(按 sprintId 查迭代名)+ `matchOriginBranch` 纯函数(LTS 精确 + 版本号子串)+ 改造 createBranch(映射表路径改 cache、code=2 时输出推荐)+ 删 assets/包拷贝 + SKILL.md 强化询问。TDD。

**Tech Stack:** TypeScript(ESM)、node:test、Teambition OpenAPI(`/v3/project/{projectId}/sprint/search`)。

## Global Constraints

- **映射表路径**:`<项目根>/.yunqudev/cache/sprintId2branch.md`(已 gitignore)。不再用插件包内 `assets/`。
- **迭代名解析(所有迭代名统一)**:去 `xxx_v` 前缀(正则 `/^[^_]+_v/`)→ `_` 切分 → 首段 = 版本号。例:`QueryX_v5.9.1_LTS` → `5.9.1_LTS` → `['5.9.1','LTS']` → 版本号 `5.9.1`。
- **远程分支匹配**:只 `release-*` 开头的参与(去 `origin/` 前缀)。非 release 不进候选。
- **LTS 精确匹配**:段数组 `includes('LTS')` 且候选含 `release-<版本号>` → best = `release-<版本号>`。
- **版本号子串匹配**:候选分支名含版本号子串 → 入候选;`release-<版本号>` 精确等于最高优;否则按版本号在分支名位置(紧跟 release- > 中间 > 末尾)排序。
- **绝对询问**:code=2 时 AI 不能自己决定 originBranch,必须问用户(哪怕 best 推荐度 100%)。
- **searchSprint 失败/git branch -r 失败不阻断**:无推荐时退化为"让用户自由输入",仍 code=2。
- **append 逻辑不变**:用户确认后仍 append 到项目级映射表,同项目同迭代第二次复用。
- 源码 ESM TypeScript,函数签名写 JSDoc。测试 `node:test` + `node:assert/strict`。
- `searchSprint` API 端点:`GET /v3/project/{projectId}/sprint/search?sprintIds=<id>`,返回 `{ result: [{ id, name, ... }] }`。

---

## 文件结构

| 文件 | 责任 | 改动 |
| --- | --- | --- |
| `packages/teambition/src/searchSprint.ts` | sprint 查询 API | 新建 |
| `packages/teambition/src/index.ts` | 导出 searchSprint | 改 |
| `apps/yunqudev/src/utils/matchOriginBranch.ts` | LTS + 版本号匹配纯函数 | 新建 |
| `apps/yunqudev/src/utils/matchOriginBranch.test.ts` | 匹配算法测试 | 新建 |
| `apps/yunqudev/src/scripts/createBranch.ts` | 映射表路径改 cache;code=2 输出推荐 | 改 |
| `apps/yunqudev/scripts/build.ts` | 移除 assets 拷贝 | 改 |
| `apps/yunqudev/skills/yunqudev/SKILL.md` | 强化"必须询问" | 改 |
| `apps/yunqudev/assets/sprintId2branch.md` | 删除 | 删 |

---

### Task 1: searchSprint API

**Files:**
- Create: `packages/teambition/src/searchSprint.ts`
- Modify: `packages/teambition/src/index.ts`(加导出)

**Interfaces:**
- Consumes: `request` from `./request`、`API_BASE` 已由 request 内部用
- Produces: `export const searchSprint(projectId, opts?): Promise<unknown>`。Task 3 的 createBranch 调用此函数。

- [ ] **Step 1: 创建 searchSprint.ts**

参照 `searchScenarioFieldConfig.ts` 模式。完整内容:

```ts
import { request } from './request'

export interface SearchSprintOptions {
  /** 迭代 ID 集合,逗号组合 */
  sprintIds?: string
  /** 迭代名字模糊查 */
  q?: string
  /** 每页长度 */
  pageSize?: number
  /** 分页标 */
  pageToken?: string
}

/**
 * 搜索项目下的迭代(sprint)。
 * 用 sprintIds 批量查时,传 { sprintIds: 'id1,id2' }。
 * @param projectId 项目 ID
 * @param opts 查询参数(sprintIds / q / pageSize / pageToken)
 * @returns Teambition 原始响应,结构 { result: [{ id, name, projectId, status, ... }] }
 */
export const searchSprint = async (
  projectId: string,
  opts?: SearchSprintOptions,
  operatorId?: string,
): Promise<unknown> => {
  if (!projectId) {
    throw new Error('projectId 不能为空')
  }

  const params = new URLSearchParams()
  if (opts?.sprintIds) params.set('sprintIds', opts.sprintIds)
  if (opts?.q) params.set('q', opts.q)
  if (opts?.pageSize) params.set('pageSize', String(opts.pageSize))
  if (opts?.pageToken) params.set('pageToken', opts.pageToken)
  const qs = params.toString()
  const path = qs ? `/v3/project/${projectId}/sprint/search?${qs}` : `/v3/project/${projectId}/sprint/search`

  return request(path, { operatorId })
}
```

- [ ] **Step 2: index.ts 加导出**

用 Edit,`oldString`:
```ts
export { searchScenarioFieldConfig } from './searchScenarioFieldConfig'
```
`newString`:
```ts
export { searchScenarioFieldConfig } from './searchScenarioFieldConfig'
export { searchSprint, type SearchSprintOptions } from './searchSprint'
```

- [ ] **Step 3: 类型检查 + 验证 API 真实可调**

```bash
pnpm typecheck
```

预期通过。然后用真实凭证试调(本仓库 task.json 有 projectId/sprintId 样例):

```bash
node --import tsx -e "
import { searchSprint } from './packages/teambition/src/searchSprint.ts'
const r = await searchSprint('673f9b3a3b52c912dc8fba4c', { sprintIds: '69b1399173892c425f79d9b2' }) as { result?: {id:string,name:string}[], code?:number }
console.log('code:', r.code)
console.log('迭代名:', r.result?.[0]?.name ?? '(无)')
"
```

(若 projectId/sprintId 不匹配你的环境,从某个 task.json 取真实值替换。)预期:code 200,打印迭代名。

- [ ] **Step 4: 提交**

```bash
git add packages/teambition/src/searchSprint.ts packages/teambition/src/index.ts
git commit -m "feat(teambition): searchSprint API — 按 sprintId 查迭代详情"
```

---

### Task 2: matchOriginBranch 纯函数 + 测试(TDD)

**Files:**
- Create: `apps/yunqudev/src/utils/matchOriginBranch.ts`
- Test: `apps/yunqudev/src/utils/matchOriginBranch.test.ts`

**Interfaces:**
- Consumes: 无(纯函数)
- Produces: `export function matchOriginBranch(sprintName: string, remoteBranches: string[]): MatchResult`、`export interface MatchResult`。Task 3 的 createBranch 调用此函数。

- [ ] **Step 1: 写失败测试(6 个 case)**

创建 `apps/yunqudev/src/utils/matchOriginBranch.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { matchOriginBranch } from './matchOriginBranch'

const REMOTE = [
  'origin/release-5.9.1',
  'origin/release-5.9.1-hzyh.7',
  'origin/release-5.10.0',
  'origin/main',
  'origin/develop',
]

test('LTS 迭代名 → best 精确匹配 release-<版本号>', () => {
  const r = matchOriginBranch('QueryX_v5.9.1_LTS', REMOTE)
  assert.equal(r.best, 'release-5.9.1')
  assert.ok(r.candidates[0] === 'release-5.9.1')
})

test('非 LTS 含版本号 → 候选含版本号子串,精确匹配 best', () => {
  const r = matchOriginBranch('Foo_v5.9.1_hzyh.7', REMOTE)
  assert.deepEqual(r.candidates, ['release-5.9.1', 'release-5.9.1-hzyh.7'])
  assert.equal(r.best, 'release-5.9.1')
})

test('版本号精确等于优先于子串匹配', () => {
  const r = matchOriginBranch('Bar_v5.10.0', REMOTE)
  assert.equal(r.best, 'release-5.10.0')
})

test('非 release- 分支不进候选(main/develop 被排除)', () => {
  const r = matchOriginBranch('Bar_v5.10.0', REMOTE)
  assert.ok(!r.candidates.includes('main'))
  assert.ok(!r.candidates.includes('develop'))
})

test('无匹配候选 → candidates 空, best undefined', () => {
  const r = matchOriginBranch('Baz_v9.9.9_LTS', REMOTE)
  assert.equal(r.best, undefined)
  assert.deepEqual(r.candidates, [])
})

test('无 xxx_v 前缀 → 版本号提取失败,返回空候选', () => {
  const r = matchOriginBranch('随便一个迭代', REMOTE)
  assert.equal(r.best, undefined)
  assert.deepEqual(r.candidates, [])
})
```

- [ ] **Step 2: 跑测试确认失败**

```bash
pnpm --filter @yq-workflow/yunqudev test
```

预期 6 个 matchOriginBranch 测试 FAIL(Cannot find module)。其他测试仍过。

- [ ] **Step 3: 写最小实现**

创建 `apps/yunqudev/src/utils/matchOriginBranch.ts`:

```ts
export interface MatchResult {
  /** 最佳推荐(无候选时 undefined) */
  best?: string
  /** 全部候选(按相关度降序,best 在首位) */
  candidates: string[]
}

/**
 * 解析迭代名:去 xxx_v 前缀 → _ 切分 → 首段 = 版本号。返回 { version, isLts }。
 * 例:QueryX_v5.9.1_LTS → { version:'5.9.1', isLts:true }
 * 无 xxx_v 前缀 → version undefined。
 */
function parseSprintName(sprintName: string): { version?: string; isLts: boolean } {
  const stripped = sprintName.replace(/^[^_]+_v/, '')
  if (stripped === sprintName) return { isLts: false } // 无 xxx_v 前缀,提取失败
  const segments = stripped.split('_').filter(Boolean)
  if (segments.length === 0) return { isLts: false }
  return { version: segments[0], isLts: segments.includes('LTS') }
}

/**
 * 按迭代名智能匹配远程 release 分支,给出推荐 originBranch。
 * 只匹配 release-* 开头的远程分支(去 origin/ 前缀)。
 * LTS + 候选含 release-<版本号> → 精确 best;否则版本号子串匹配排序。
 * @param sprintName 迭代名称(如 QueryX_v5.9.1_LTS)
 * @param remoteBranches 远程分支全名数组(如 ['origin/release-5.9.1', 'origin/main'])
 */
export function matchOriginBranch(sprintName: string, remoteBranches: string[]): MatchResult {
  const { version, isLts } = parseSprintName(sprintName)
  if (!version) return { candidates: [] }

  // 只取 release-* 开头,去 origin/ 前缀
  const releaseBranches = remoteBranches
    .map((b) => b.replace(/^origin\//, ''))
    .filter((b) => b.startsWith('release-'))

  // 含版本号子串的候选
  const matched = releaseBranches.filter((b) => b.includes(version))

  if (matched.length === 0) return { candidates: [] }

  const exact = `release-${version}`
  // 排序:精确等于最高优;否则按版本号在分支名中的位置(indexOf 越小越前)
  const sorted = [...matched].sort((a, b) => {
    if (a === exact) return -1
    if (b === exact) return 1
    return a.indexOf(version) - b.indexOf(version)
  })

  // best: LTS 时若含精确匹配则取精确;否则取排序首项
  let best: string | undefined
  if (isLts && matched.includes(exact)) {
    best = exact
  } else {
    best = sorted[0]
  }

  // candidates 去重,best 在首位
  const candidates = best && sorted[0] !== best ? [best, ...sorted.filter((b) => b !== best)] : sorted

  return { best, candidates }
}
```

- [ ] **Step 4: 跑测试确认通过**

```bash
pnpm --filter @yq-workflow/yunqudev test
```

预期:全部通过(原有 + matchOriginBranch 6 个)。

- [ ] **Step 5: 提交**

```bash
git add apps/yunqudev/src/utils/matchOriginBranch.ts apps/yunqudev/src/utils/matchOriginBranch.test.ts
git commit -m "feat(yunqudev): matchOriginBranch 纯函数 — LTS 精确 + 版本号子串匹配 release 分支"
```

---

### Task 3: createBranch 改造 + 删 assets + build.ts

**Files:**
- Modify: `apps/yunqudev/src/scripts/createBranch.ts`(映射表路径、TaskData 加 projectId、code=2 输出推荐)
- Modify: `apps/yunqudev/scripts/build.ts`(移除 assets 拷贝)
- Delete: `apps/yunqudev/assets/sprintId2branch.md`

**Interfaces:**
- Consumes: Task 1 的 `searchSprint`、Task 2 的 `matchOriginBranch`、`resolveCacheDir` from `../utils/projectRoot`
- Produces: createBranch code=2 时 stderr 含迭代名/推荐/候选,映射表落 `.yunqudev/cache/`

- [ ] **Step 1: createBranch.ts — 改映射表路径 + TaskData 加 projectId**

用 Edit。`oldString`(第 5-13 行 imports + sprintMapPath):
```ts
import { readFileSync, writeFileSync, appendFileSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync, type SpawnSyncReturns } from 'node:child_process'
import { resolveWorkflowRoot } from '../utils/projectRoot'

const __dirname = dirname(fileURLToPath(import.meta.url))
const workflowRoot = resolveWorkflowRoot()
const sprintMapPath = resolve(__dirname, '..', 'assets', 'sprintId2branch.md')
```
`newString`:
```ts
import { readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync, type SpawnSyncReturns } from 'node:child_process'
import { resolveWorkflowRoot, resolveCacheDir } from '../utils/projectRoot'
import { searchSprint } from '@yq-workflow/teambition'
import { matchOriginBranch } from '../utils/matchOriginBranch'

const __dirname = dirname(fileURLToPath(import.meta.url))
const workflowRoot = resolveWorkflowRoot()
const sprintMapPath = resolve(resolveCacheDir(), 'sprintId2branch.md')
```

TaskData 加 projectId。`oldString`:
```ts
interface TaskData {
  sfcName?: string
  sprintId?: string
}
```
`newString`:
```ts
interface TaskData {
  sfcName?: string
  sprintId?: string
  projectId?: string
}
```

- [ ] **Step 2: createBranch.ts — findOriginBranch 路径不存在时返回 undefined(已满足),appendFileSync 处确保目录存在**

`oldString`(append 那段,第 111-114 行):
```ts
  if (args['origin-branch']) {
    originBranch = args['origin-branch'] as string
    appendFileSync(sprintMapPath, `|${task.sprintId}|${originBranch}\n`, 'utf8')
    console.error(`已追加映射：${task.sprintId} → ${originBranch}`)
```
`newString`:
```ts
  if (args['origin-branch']) {
    originBranch = args['origin-branch'] as string
    mkdirSync(dirname(sprintMapPath), { recursive: true })
    appendFileSync(sprintMapPath, `|${task.sprintId}|${originBranch}\n`, 'utf8')
    console.error(`已追加映射：${task.sprintId} → ${originBranch}（项目级 ${sprintMapPath}）`)
```

- [ ] **Step 3: createBranch.ts — code=2 路径输出推荐**

`oldString`(第 115-121 行,缺映射的 else 分支):
```ts
  } else {
    console.error(`sprintId ${task.sprintId} 在 assets/sprintId2branch.md 中无映射。`)
    console.error(
      '请用 --origin-branch <release-x.y.z> 提供（如 release-5.9.1），由 skill 兜底询问后传入。',
    )
    process.exit(EXIT_NO_MAPPING)
  }
```
`newString`:
```ts
  } else {
    // 无映射:查迭代名 + 匹配远程 release 分支,输出推荐候选(失败不阻断)
    console.error(`sprintId ${task.sprintId} 无 originBranch 映射。`)
    try {
      const sprintRes = (await searchSprint(task.projectId ?? '', { sprintIds: task.sprintId })) as {
        result?: Array<{ id: string; name: string }>
      }
      const sprintName = sprintRes.result?.[0]?.name
      if (sprintName) {
        console.error(`迭代名称: ${sprintName}`)
        const remoteBranches = spawnSync('git', ['branch', '-r'], { encoding: 'utf8' })
          .stdout.split('\n')
          .map((l) => l.trim())
          .filter(Boolean)
        const { best, candidates } = matchOriginBranch(sprintName, remoteBranches)
        if (best) {
          console.error(`推荐 originBranch: ${best}`)
          if (candidates.length > 1) {
            console.error(`候选: ${candidates.join(', ')}`)
          }
        } else if (candidates.length > 0) {
          console.error(`候选: ${candidates.join(', ')}`)
        } else {
          console.error('未匹配到 release 分支,请手动提供。')
        }
      }
    } catch (err) {
      console.error(`(查迭代/匹配分支失败,跳过推荐:${(err as Error).message})`)
    }
    console.error('请用 --origin-branch <release-x.y.z> 提供,必须询问用户确认。')
    process.exit(EXIT_NO_MAPPING)
  }
```

注意:这段代码用了 `await`,需要把 `findOriginBranch` 调用所在的代码块改为 async。当前 createBranch 是顶层脚本(无 async main)。看文件末尾确认结构,若顶层不是 async 函数,需把第 107-122 行这段包进一个 async IIFE 或把整个 main 逻辑包成 async 函数。

**重要**:因为加了 `await searchSprint`,需要把这段逻辑包进 async。检查 createBranch.ts 当前结构(顶层执行 vs main 函数),若顶层非 async,在 Step 3 实现时用 `(async () => { ... })()` 包裹 code=2 这段,或把整个主流程改成 `async function main()` + `void main()`(参照 devFlow.ts 模式)。**实现时按文件实际结构调整,确保 await 合法。**

- [ ] **Step 4: 删 assets/sprintId2branch.md**

```bash
git rm apps/yunqudev/assets/sprintId2branch.md
```

- [ ] **Step 5: build.ts 移除 assets 拷贝**

`oldString`(第 101-104 行):
```ts
  // 3b. 拷贝 assets（sprintId2branch.md 等，createBranch 依赖）
  if (existsSync(join(ROOT, 'assets'))) {
    cpSync(join(ROOT, 'assets'), join(DIST, 'opencode', 'assets'), { recursive: true })
  }
```
`newString`:(整段删除,留空行)
```ts

```

- [ ] **Step 6: 类型检查 + 构建 + 测试 + lint + format**

```bash
pnpm verify
```

预期全绿。build 不再报 assets 缺失(已移除拷贝逻辑)。

- [ ] **Step 7: 提交**

```bash
git add apps/yunqudev/src/scripts/createBranch.ts apps/yunqudev/scripts/build.ts
git rm apps/yunqudev/assets/sprintId2branch.md 2>/dev/null || true
git commit -m "feat(yunqudev): 映射表迁移项目级 cache + code=2 智能推荐 originBranch

映射表从 assets/(随插件分发、入 git)迁移到 .yunqudev/cache/(项目隔离、
不入 git)。code=2 时查迭代名 + 匹配远程 release 分支输出推荐候选。"
```

---

### Task 4: SKILL.md 强化"必须询问"

**Files:**
- Modify: `apps/yunqudev/skills/yunqudev/SKILL.md`

- [ ] **Step 1: 切换分支步强化询问措辞**

`oldString`(第 77 行):
```
调 `yunqudev_branch`。**失败 code=2** = 缺 sprintId 映射 → 询问用户 `originBranch`（形如 `release-5.9.1`），带 `originBranch` 参数重试 `yunqudev_branch`。**成功后用 `todowrite` 把第 2 条 todo（切换分支）同步为 `completed`。**
```
`newString`:
```
调 `yunqudev_branch`。**失败 code=2** = 缺 sprintId 映射 → **绝对不能自己决定 originBranch,必须询问用户**。工具 stderr 里已含迭代名称 + 推荐 originBranch(基于迭代名与远程 release 分支的智能匹配)+ 候选清单,把推荐作为默认选项呈现给用户确认。用户选定后带 `originBranch` 参数重试 `yunqudev_branch`。**成功后用 `todowrite` 把第 2 条 todo（切换分支）同步为 `completed`。**
```

- [ ] **Step 2: 错误处理章节强化**

`oldString`(第 125 行):
```
- **branch code=2**：缺 sprintId 映射 → 问 originBranch 重试。
```
`newString`:
```
- **branch code=2**：缺 sprintId 映射 → **必须询问用户** originBranch(stderr 含推荐候选,不能自己决定),用户确认后带 originBranch 重试。
```

- [ ] **Step 3: 通读 SKILL.md 确认**

用 Read 读 SKILL.md,确认两处措辞都含"必须询问用户/不能自己决定"。

- [ ] **Step 4: 提交**

```bash
git add apps/yunqudev/skills/yunqudev/SKILL.md
git commit -m "docs(yunqudev): 强化 code=2 必须询问用户,不能自己决定 originBranch"
```

---

## 验证矩阵

| spec 验证点 | 覆盖步骤 |
| --- | --- |
| assets/sprintId2branch.md 不存在,build 不拷贝 assets | Task 3 Step 4 + Step 5 |
| 新项目首次切分支 → code=2 + stderr 含迭代名/推荐/候选 | Task 3 Step 3 |
| LTS `QueryX_v5.9.1_LTS` → best `release-5.9.1` | Task 2 测试 case 1 |
| 非 LTS 版本号子串匹配 | Task 2 测试 case 2 |
| 非 release 分支不进候选 | Task 2 测试 case 4 |
| 无候选 → 空候选让用户输入 | Task 2 测试 case 5 |
| 无 xxx_v 前缀 → 版本号提取失败空候选 | Task 2 测试 case 6 |
| append 到 .yunqudev/cache/(项目级) | Task 3 Step 2 |
| SKILL.md 明确必须询问 | Task 4 |
| searchSprint API 真实可调 | Task 1 Step 3 |
