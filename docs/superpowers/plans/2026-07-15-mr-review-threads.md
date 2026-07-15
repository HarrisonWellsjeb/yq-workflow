# MR 评审评论分析与处理 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让 yunqudev 插件能拉取 GitLab MR 评审 threads、分析每条评论合理性、修复合理评论（改代码+commit+push+回复+resolve）、反驳不合理评论（回复+resolve）。

**Architecture:** 方案 A — 单工具+AI 编排。新增 3 个 GitLab API 方法（拉取 discussions、回复 note、resolve discussion），新增 2 个 yunqudev 脚本（getMrThreads、replyMrThread），在 plugin.ts 注册 2 个新工具，新增 1 个 review-mr skill 引导完整流程。

**Tech Stack:** TypeScript（ESM）、Node.js ≥20、node:test（单元测试）、esbuild（打包）、GitLab REST API v4。

## Global Constraints

- 所有源码为 `.ts`（无 `.js` 源码文件），ESM（`"type": "module"`）
- 函数签名需写 JSDoc
- GitLab API 方法遵循现有模式：`getGitlabConfig()` 取配置 → `fetch` → 错误处理 → 返回 JSON
- yunqudev 脚本遵循现有模式：`parseArgs` → 读 `mr.json`/`branch.json` → 调 API → stdout 输出 JSON
- push 语句固定为 `git push -u origin <sourceBranch>`（与 createMr.ts:229 一致）
- 测试用 `node:test` + `node:assert/strict`

---

## 文件结构

### 新增文件

| 文件 | 职责 |
|------|------|
| `packages/gitlab/src/getMergeRequestDiscussions.ts` | GitLab API：`GET /projects/:id/merge_requests/:iid/discussions` |
| `packages/gitlab/src/createMergeRequestNote.ts` | GitLab API：`POST .../discussions/:discussion_id/notes` |
| `packages/gitlab/src/resolveDiscussion.ts` | GitLab API：`PUT .../discussions/:discussion_id?resolved=true` |
| `packages/gitlab/src/discussionTypes.ts` | Discussion/Note 类型定义 |
| `apps/yunqudev/src/scripts/getMrThreads.ts` | 脚本：拉取 MR unresolved threads |
| `apps/yunqudev/src/scripts/replyMrThread.ts` | 脚本：回复评论 + resolve + push |
| `apps/yunqudev/src/utils/filterThreads.test.ts` | threads 过滤逻辑单元测试 |
| `apps/yunqudev/skills/review-mr/SKILL.md` | review-mr skill 定义 |

### 修改文件

| 文件 | 变更 |
|------|------|
| `packages/gitlab/src/index.ts` | 导出 3 个新方法 + 类型 |
| `apps/yunqudev/opencode/plugin.ts` | 注册 2 个新工具 |

---

### Task 1: GitLab API — 类型定义 + getMergeRequestDiscussions

**Files:**
- Create: `packages/gitlab/src/discussionTypes.ts`
- Create: `packages/gitlab/src/getMergeRequestDiscussions.ts`

**Interfaces:**
- Produces: `DiscussionNote`、`Discussion`、`getMergeRequestDiscussions(projectId: string, mrIid: string | number): Promise<Discussion[]>`

- [ ] **Step 1: 创建类型定义文件**

创建 `packages/gitlab/src/discussionTypes.ts`：

```typescript
/** MR discussion 中的单条 note（评论）。 */
export interface DiscussionNote {
  id: number
  type: string | null
  body: string
  attachment: string | null
  author: {
    id: number
    name: string
    username: string
    state: string
    avatar_url: string | null
    web_url: string
  }
  created_at: string
  updated_at: string
  system: boolean
  noteable_id: number
  noteable_type: string
  project_id: number | null
  resolvable: boolean
  resolved: boolean
  resolved_by: {
    id: number
    name: string
    username: string
    state: string
    avatar_url: string | null
    web_url: string
  } | null
  noteable_iid: number
  position: {
    base_sha: string
    start_sha: string
    head_sha: string
    old_path: string | null
    new_path: string | null
    position_type: string
    old_line: number | null
    new_line: number | null
  } | null
}

/** MR discussion thread（包含一组 notes）。 */
export interface Discussion {
  id: string
  individual_note: boolean
  notes: DiscussionNote[]
}
```

- [ ] **Step 2: 创建 getMergeRequestDiscussions 方法**

创建 `packages/gitlab/src/getMergeRequestDiscussions.ts`：

```typescript
import { getGitlabConfig } from './config'
import type { Discussion } from './discussionTypes'

/**
 * 获取指定 MR 的所有 discussion threads（含评论、位置、resolve 状态）。
 * @param projectId GitLab 项目 ID（URL 编码）
 * @param mrIid MR 内部编号
 * @returns discussion 列表（每个含 notes 数组）
 */
export const getMergeRequestDiscussions = async (
  projectId: string,
  mrIid: string | number,
): Promise<Discussion[]> => {
  const { API_BASE, TOKEN } = await getGitlabConfig()
  const res = await fetch(
    `${API_BASE}/projects/${projectId}/merge_requests/${mrIid}/discussions`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${TOKEN}` },
    },
  )

  if (!res.ok) {
    const text = await res.text()
    throw new Error(`获取 MR discussions 失败：${res.status} ${res.statusText} - ${text}`)
  }

  return (await res.json()) as Discussion[]
}
```

- [ ] **Step 3: 更新 index.ts 导出**

在 `packages/gitlab/src/index.ts` 的末尾（第 21 行后）添加：

```typescript
export { getMergeRequestDiscussions } from './getMergeRequestDiscussions'
export type { Discussion, DiscussionNote } from './discussionTypes'
```

- [ ] **Step 4: 类型检查**

Run: `pnpm --filter @yq-workflow/gitlab exec tsc --noEmit`
Expected: PASS（无错误）

- [ ] **Step 5: Commit**

```bash
git add packages/gitlab/src/discussionTypes.ts packages/gitlab/src/getMergeRequestDiscussions.ts packages/gitlab/src/index.ts
git commit -m "feat(gitlab): add getMergeRequestDiscussions API method"
```

---

### Task 2: GitLab API — createMergeRequestNote

**Files:**
- Create: `packages/gitlab/src/createMergeRequestNote.ts`
- Modify: `packages/gitlab/src/index.ts`

**Interfaces:**
- Consumes: `getGitlabConfig()` from `./config`
- Produces: `createMergeRequestNote(projectId: string, mrIid: string | number, discussionId: string, body: string): Promise<DiscussionNote>`

- [ ] **Step 1: 创建 createMergeRequestNote 方法**

创建 `packages/gitlab/src/createMergeRequestNote.ts`：

```typescript
import { getGitlabConfig } from './config'
import type { DiscussionNote } from './discussionTypes'

/**
 * 在指定 MR discussion thread 下回复评论。
 * @param projectId GitLab 项目 ID（URL 编码）
 * @param mrIid MR 内部编号
 * @param discussionId discussion thread ID
 * @param body 评论内容（支持 Markdown）
 * @returns 创建的 note 对象
 */
export const createMergeRequestNote = async (
  projectId: string,
  mrIid: string | number,
  discussionId: string,
  body: string,
): Promise<DiscussionNote> => {
  const { API_BASE, TOKEN } = await getGitlabConfig()
  const res = await fetch(
    `${API_BASE}/projects/${projectId}/merge_requests/${mrIid}/discussions/${discussionId}/notes`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ body }),
    },
  )

  if (!res.ok) {
    const text = await res.text()
    throw new Error(`回复 MR 评论失败：${res.status} ${res.statusText} - ${text}`)
  }

  return (await res.json()) as DiscussionNote
}
```

- [ ] **Step 2: 更新 index.ts 导出**

在 `packages/gitlab/src/index.ts` 的导出末尾添加：

```typescript
export { createMergeRequestNote } from './createMergeRequestNote'
```

- [ ] **Step 3: 类型检查**

Run: `pnpm --filter @yq-workflow/gitlab exec tsc --noEmit`
Expected: PASS

- [ ] **Step 4: Commit**

```bash
git add packages/gitlab/src/createMergeRequestNote.ts packages/gitlab/src/index.ts
git commit -m "feat(gitlab): add createMergeRequestNote API method"
```

---

### Task 3: GitLab API — resolveDiscussion

**Files:**
- Create: `packages/gitlab/src/resolveDiscussion.ts`
- Modify: `packages/gitlab/src/index.ts`

**Interfaces:**
- Consumes: `getGitlabConfig()` from `./config`
- Produces: `resolveDiscussion(projectId: string, mrIid: string | number, discussionId: string, resolved: boolean): Promise<Discussion>`

- [ ] **Step 1: 创建 resolveDiscussion 方法**

创建 `packages/gitlab/src/resolveDiscussion.ts`：

```typescript
import { getGitlabConfig } from './config'
import type { Discussion } from './discussionTypes'

/**
 * resolve 或 unresolve 指定 MR discussion thread。
 * @param projectId GitLab 项目 ID（URL 编码）
 * @param mrIid MR 内部编号
 * @param discussionId discussion thread ID
 * @param resolved true=resolve，false=unresolve
 * @returns 更新后的 discussion 对象
 */
export const resolveDiscussion = async (
  projectId: string,
  mrIid: string | number,
  discussionId: string,
  resolved: boolean,
): Promise<Discussion> => {
  const { API_BASE, TOKEN } = await getGitlabConfig()
  const res = await fetch(
    `${API_BASE}/projects/${projectId}/merge_requests/${mrIid}/discussions/${discussionId}?resolved=${resolved}`,
    {
      method: 'PUT',
      headers: { Authorization: `Bearer ${TOKEN}` },
    },
  )

  if (!res.ok) {
    const text = await res.text()
    throw new Error(`resolve discussion 失败：${res.status} ${res.statusText} - ${text}`)
  }

  return (await res.json()) as Discussion
}
```

- [ ] **Step 2: 更新 index.ts 导出**

在 `packages/gitlab/src/index.ts` 的导出末尾添加：

```typescript
export { resolveDiscussion } from './resolveDiscussion'
```

- [ ] **Step 3: 类型检查**

Run: `pnpm --filter @yq-workflow/gitlab exec tsc --noEmit`
Expected: PASS

- [ ] **Step 4: Commit**

```bash
git add packages/gitlab/src/resolveDiscussion.ts packages/gitlab/src/index.ts
git commit -m "feat(gitlab): add resolveDiscussion API method"
```

---

### Task 4: threads 过滤逻辑 + 单元测试

**Files:**
- Create: `apps/yunqudev/src/utils/filterThreads.ts`
- Create: `apps/yunqudev/src/utils/filterThreads.test.ts`

**Interfaces:**
- Consumes: `Discussion`、`DiscussionNote` from `@yq-workflow/gitlab`
- Produces: `filterUnresolvedThreads(discussions: Discussion[], includeResolved: boolean): FilteredThread[]`

这个 utils 函数把原始 GitLab discussions 结构扁平化为 AI 友好的 thread 列表，并过滤系统消息和已 resolved 的线程。抽出为纯函数是为了可测试。

- [ ] **Step 1: 写失败测试**

创建 `apps/yunqudev/src/utils/filterThreads.test.ts`：

```typescript
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { filterUnresolvedThreads } from './filterThreads'
import type { Discussion } from '@yq-workflow/gitlab'

function makeDiscussion(overrides: Partial<Discussion> = {}): Discussion {
  return {
    id: 'disc-1',
    individual_note: false,
    notes: [
      {
        id: 1,
        type: null,
        body: '建议用 useMemo',
        attachment: null,
        author: { id: 10, name: '张三', username: 'zhangsan', state: 'active', avatar_url: null, web_url: '' },
        created_at: '2026-07-15T10:00:00Z',
        updated_at: '2026-07-15T10:00:00Z',
        system: false,
        noteable_id: 1,
        noteable_type: 'MergeRequest',
        project_id: 1,
        resolvable: true,
        resolved: false,
        resolved_by: null,
        noteable_iid: 42,
        position: {
          base_sha: 'abc',
          start_sha: 'abc',
          head_sha: 'def',
          old_path: 'src/App.tsx',
          new_path: 'src/App.tsx',
          position_type: 'text',
          old_line: null,
          new_line: 42,
        },
      },
    ],
    ...overrides,
  }
}

test('过滤掉 system 消息', () => {
  const sys = makeDiscussion({
    notes: [
      {
        ...makeDiscussion().notes[0],
        id: 99,
        system: true,
        body: 'pushed 1 new commit',
      },
    ],
  })
  const result = filterUnresolvedThreads([sys], false)
  assert.equal(result.length, 0)
})

test('过滤掉已 resolved 且 includeResolved=false', () => {
  const resolved = makeDiscussion({
    notes: [
      {
        ...makeDiscussion().notes[0],
        resolved: true,
        resolvable: true,
      },
    ],
  })
  const result = filterUnresolvedThreads([resolved], false)
  assert.equal(result.length, 0)
})

test('保留 unresolved 且 resolvable', () => {
  const unresolved = makeDiscussion()
  const result = filterUnresolvedThreads([unresolved], false)
  assert.equal(result.length, 1)
  assert.equal(result[0].discussion_id, 'disc-1')
  assert.equal(result[0].author.name, '张三')
  assert.equal(result[0].body, '建议用 useMemo')
  assert.equal(result[0].file, 'src/App.tsx')
  assert.equal(result[0].line, 42)
  assert.equal(result[0].resolved, false)
})

test('includeResolved=true 保留已 resolved', () => {
  const resolved = makeDiscussion({
    notes: [
      {
        ...makeDiscussion().notes[0],
        resolved: true,
      },
    ],
  })
  const result = filterUnresolvedThreads([resolved], true)
  assert.equal(result.length, 1)
  assert.equal(result[0].resolved, true)
})

test('过滤掉 resolvable=false 的普通评论', () => {
  const notResolvable = makeDiscussion({
    notes: [
      {
        ...makeDiscussion().notes[0],
        resolvable: false,
      },
    ],
  })
  const result = filterUnresolvedThreads([notResolvable], false)
  assert.equal(result.length, 0)
})

test('多条 notes 的 discussion 取第一条 non-system note 作为主体', () => {
  const multi = makeDiscussion({
    notes: [
      {
        ...makeDiscussion().notes[0],
        body: '原始评论',
      },
      {
        ...makeDiscussion().notes[0],
        id: 2,
        body: '回复内容',
        author: { id: 11, name: '李四', username: 'lisi', state: 'active', avatar_url: null, web_url: '' },
      },
    ],
  })
  const result = filterUnresolvedThreads([multi], false)
  assert.equal(result.length, 1)
  assert.equal(result[0].body, '原始评论')
  assert.equal(result[0].replies.length, 1)
  assert.equal(result[0].replies[0].author.name, '李四')
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `pnpm --filter @yq-workflow/yunqudev exec node --import tsx --test src/utils/filterThreads.test.ts`
Expected: FAIL（`Cannot find module './filterThreads'`）

- [ ] **Step 3: 实现 filterUnresolvedThreads**

创建 `apps/yunqudev/src/utils/filterThreads.ts`：

```typescript
import type { Discussion, DiscussionNote } from '@yq-workflow/gitlab'

/** 扁平化后的单个 thread（AI 友好结构）。 */
export interface FilteredThread {
  discussion_id: string
  author: { name: string; username: string }
  body: string
  file: string | null
  line: number | null
  resolved: boolean
  created_at: string
  replies: {
    author: { name: string; username: string }
    body: string
    created_at: string
  }[]
}

/**
 * 把原始 GitLab discussions 过滤+扁平化为 AI 友好的 thread 列表。
 * 过滤规则：排除 system 消息；默认排除已 resolved（includeResolved=false）；排除 resolvable=false。
 * @param discussions GitLab API 返回的原始 discussions
 * @param includeResolved 是否保留已 resolved 的 thread
 * @returns 扁平化后的 thread 列表
 */
export const filterUnresolvedThreads = (
  discussions: Discussion[],
  includeResolved: boolean,
): FilteredThread[] => {
  const threads: FilteredThread[] = []

  for (const disc of discussions) {
    const notes = disc.notes
    if (!notes || notes.length === 0) continue

    const firstNote = notes.find((n) => !n.system)
    if (!firstNote) continue

    const resolved = firstNote.resolved
    if (resolved && !includeResolved) continue
    if (!firstNote.resolvable) continue

    const replies = notes
      .filter((n) => !n.system && n.id !== firstNote.id)
      .map((n) => ({
        author: { name: n.author.name, username: n.author.username },
        body: n.body,
        created_at: n.created_at,
      }))

    threads.push({
      discussion_id: disc.id,
      author: { name: firstNote.author.name, username: firstNote.author.username },
      body: firstNote.body,
      file: firstNote.position?.new_path ?? null,
      line: firstNote.position?.new_line ?? null,
      resolved,
      created_at: firstNote.created_at,
      replies,
    })
  }

  return threads
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `pnpm --filter @yq-workflow/yunqudev exec node --import tsx --test src/utils/filterThreads.test.ts`
Expected: PASS（6 tests）

- [ ] **Step 5: 类型检查**

Run: `pnpm --filter @yq-workflow/yunqudev exec tsc --noEmit`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add apps/yunqudev/src/utils/filterThreads.ts apps/yunqudev/src/utils/filterThreads.test.ts
git commit -m "feat(yunqudev): add filterUnresolvedThreads util with tests"
```

---

### Task 5: 脚本 getMrThreads.ts

**Files:**
- Create: `apps/yunqudev/src/scripts/getMrThreads.ts`

**Interfaces:**
- Consumes: `getMergeRequestDiscussions` from `@yq-workflow/gitlab`，`filterUnresolvedThreads` from `../utils/filterThreads`，`resolveGitlabProjectId` from `../utils/getGitlabProjectId`
- Produces: CLI stdout JSON `{ ok, mr, threads, total, unresolved }`

- [ ] **Step 1: 创建 getMrThreads.ts 脚本**

创建 `apps/yunqudev/src/scripts/getMrThreads.ts`：

```typescript
#!/usr/bin/env node
// 拉取当前 MR 的所有评审 threads（过滤系统消息，默认只返回 unresolved）。
// 用法: node getMrThreads.js --tb-id <shortId> [--include-resolved]
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { getMergeRequestDiscussions } from '@yq-workflow/gitlab'
import { resolveGitlabProjectId } from '../utils/getGitlabProjectId'
import { resolveWorkflowRoot } from '../utils/projectRoot'
import { filterUnresolvedThreads } from '../utils/filterThreads'

type Args = Record<string, string | boolean>

const parseArgs = (argv: string[], booleans: string[] = []): Args => {
  const args: Args = {}
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const key = argv[i].slice(2)
      if (booleans.includes(key)) {
        args[key] = true
      } else {
        args[key] = argv[i + 1]
        i++
      }
    }
  }
  return args
}

const args = parseArgs(process.argv.slice(2), ['include-resolved'])

if (!args['tb-id']) {
  console.error('缺少必填参数：--tb-id <shortId>')
  console.error('用法: node getMrThreads.js --tb-id <shortId> [--include-resolved]')
  process.exit(1)
}

const tbId = args['tb-id'] as string
const includeResolved = args['include-resolved'] === true
const workflowRoot = resolveWorkflowRoot()
const mrPath = resolve(workflowRoot, tbId, 'mr.json')

if (!existsSync(mrPath)) {
  console.log(
    JSON.stringify({
      ok: false,
      code: 1,
      message: `未找到 MR 信息（${mrPath}），请先调 yunqudev_post 创建 MR`,
    }),
  )
  process.exit(0)
}

const mrMeta = JSON.parse(readFileSync(mrPath, 'utf8')) as {
  iid?: number
  web_url?: string
  title?: string
}

if (!mrMeta.iid) {
  console.log(JSON.stringify({ ok: false, code: 1, message: 'mr.json 缺少 iid 字段' }))
  process.exit(0)
}

const mrIid = mrMeta.iid
const projectId = resolveGitlabProjectId()

console.error(`projectId : ${projectId}`)
console.error(`mrIid    : ${mrIid}`)

try {
  const discussions = await getMergeRequestDiscussions(projectId, mrIid)
  const threads = filterUnresolvedThreads(discussions, includeResolved)
  const unresolved = threads.filter((t) => !t.resolved).length

  console.log(
    JSON.stringify({
      ok: true,
      mr: {
        iid: mrIid,
        web_url: mrMeta.web_url ?? '',
        title: mrMeta.title ?? '',
      },
      threads,
      total: threads.length,
      unresolved,
    }),
  )
} catch (e) {
  console.log(
    JSON.stringify({
      ok: false,
      code: 1,
      message: e instanceof Error ? e.message : String(e),
    }),
  )
}
```

- [ ] **Step 2: 类型检查**

Run: `pnpm --filter @yq-workflow/yunqudev exec tsc --noEmit`
Expected: PASS

- [ ] **Step 3: 构建**

Run: `pnpm --filter @yq-workflow/yunqudev exec node scripts/build.ts -- --target scripts`
Expected: 输出含 `getMrThreads.js`

- [ ] **Step 4: Commit**

```bash
git add apps/yunqudev/src/scripts/getMrThreads.ts
git commit -m "feat(yunqudev): add getMrThreads script to fetch MR review threads"
```

---

### Task 6: 脚本 replyMrThread.ts

**Files:**
- Create: `apps/yunqudev/src/scripts/replyMrThread.ts`

**Interfaces:**
- Consumes: `createMergeRequestNote`、`resolveDiscussion` from `@yq-workflow/gitlab`，`resolveGitlabProjectId` from `../utils/getGitlabProjectId`
- Produces: CLI stdout JSON `{ ok, discussion_id, note_id, resolved, pushed }`

- [ ] **Step 1: 创建 replyMrThread.ts 脚本**

创建 `apps/yunqudev/src/scripts/replyMrThread.ts`：

```typescript
#!/usr/bin/env node
// 在指定 MR discussion thread 下回复评论，可选 resolve，可选先 push。
// 用法: node replyMrThread.js --tb-id <id> --discussion-id <did> --body <text> [--resolve] [--push]
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createMergeRequestNote, resolveDiscussion } from '@yq-workflow/gitlab'
import { resolveGitlabProjectId } from '../utils/getGitlabProjectId'
import { resolveWorkflowRoot } from '../utils/projectRoot'

type Args = Record<string, string | boolean>
type SpawnResult = { status: number | null; stdout: string; stderr: string }

const parseArgs = (argv: string[], booleans: string[] = []): Args => {
  const args: Args = {}
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const key = argv[i].slice(2)
      if (booleans.includes(key)) {
        args[key] = true
      } else {
        args[key] = argv[i + 1]
        i++
      }
    }
  }
  return args
}

const git = (a: string[]): SpawnResult =>
  spawnSync('git', a, { encoding: 'utf8' }) as unknown as SpawnResult

const args = parseArgs(process.argv.slice(2), ['resolve', 'push'])

if (!args['tb-id'] || !args['discussion-id'] || !args['body']) {
  console.error('缺少必填参数：--tb-id <id> --discussion-id <did> --body <text>')
  console.error('用法: node replyMrThread.js --tb-id <id> --discussion-id <did> --body <text> [--resolve] [--push]')
  process.exit(1)
}

const tbId = args['tb-id'] as string
const discussionId = args['discussion-id'] as string
const body = args['body'] as string
const shouldResolve = args['resolve'] === true
const shouldPush = args['push'] === true
const workflowRoot = resolveWorkflowRoot()
const mrPath = resolve(workflowRoot, tbId, 'mr.json')

if (!existsSync(mrPath)) {
  console.log(
    JSON.stringify({ ok: false, code: 1, message: `未找到 MR 信息（${mrPath}），请先调 yunqudev_post 创建 MR` }),
  )
  process.exit(0)
}

const mrMeta = JSON.parse(readFileSync(mrPath, 'utf8')) as { iid?: number }
if (!mrMeta.iid) {
  console.log(JSON.stringify({ ok: false, code: 1, message: 'mr.json 缺少 iid 字段' }))
  process.exit(0)
}

const mrIid = mrMeta.iid
const projectId = resolveGitlabProjectId()

// 可选 push：复用 createMr.ts 的 push 语句 git push -u origin <sourceBranch>
if (shouldPush) {
  const branchPath = resolve(workflowRoot, tbId, 'branch.json')
  if (!existsSync(branchPath)) {
    console.log(JSON.stringify({ ok: false, code: 1, message: `未找到 branch.json，无法 push` }))
    process.exit(0)
  }
  const branchMeta = JSON.parse(readFileSync(branchPath, 'utf8')) as { branch?: string }
  const sourceBranch = branchMeta.branch
  if (!sourceBranch) {
    console.log(JSON.stringify({ ok: false, code: 1, message: 'branch.json 缺少 branch 字段' }))
    process.exit(0)
  }
  console.error(`git push -u origin ${sourceBranch}`)
  const r = spawnSync('git', ['push', '-u', 'origin', sourceBranch], { stdio: 'inherit' })
  if (r.status !== 0) {
    console.log(JSON.stringify({ ok: false, code: 1, message: `git push 失败（exit ${r.status}）` }))
    process.exit(0)
  }
}

console.error(`projectId    : ${projectId}`)
console.error(`mrIid        : ${mrIid}`)
console.error(`discussionId : ${discussionId}`)
console.error(`body         : ${body.slice(0, 80)}${body.length > 80 ? '...' : ''}`)
console.error(`resolve      : ${shouldResolve}`)

try {
  const note = await createMergeRequestNote(projectId, mrIid, discussionId, body)
  console.error(`回复成功：note_id=${note.id}`)

  let resolved = false
  if (shouldResolve) {
    try {
      await resolveDiscussion(projectId, mrIid, discussionId, true)
      resolved = true
      console.error(`已 resolve discussion: ${discussionId}`)
    } catch (e) {
      console.error(`resolve 失败（评论已发出）：${e instanceof Error ? e.message : String(e)}`)
    }
  }

  console.log(
    JSON.stringify({
      ok: true,
      discussion_id: discussionId,
      note_id: note.id,
      resolved,
      pushed: shouldPush,
    }),
  )
} catch (e) {
  console.log(
    JSON.stringify({
      ok: false,
      code: 1,
      message: e instanceof Error ? e.message : String(e),
    }),
  )
}
```

- [ ] **Step 2: 类型检查**

Run: `pnpm --filter @yq-workflow/yunqudev exec tsc --noEmit`
Expected: PASS

- [ ] **Step 3: 构建**

Run: `pnpm --filter @yq-workflow/yunqudev exec node scripts/build.ts -- --target scripts`
Expected: 输出含 `replyMrThread.js`

- [ ] **Step 4: Commit**

```bash
git add apps/yunqudev/src/scripts/replyMrThread.ts
git commit -m "feat(yunqudev): add replyMrThread script to reply+resolve+push MR threads"
```

---

### Task 7: plugin.ts 注册新工具

**Files:**
- Modify: `apps/yunqudev/opencode/plugin.ts:214`（在 `yunqudev_e2e_report` 之后添加两个新工具）

**Interfaces:**
- Consumes: `run()`、`fmt()` from plugin.ts

- [ ] **Step 1: 在 plugin.ts 的 tool 对象中添加两个新工具**

在 `apps/yunqudev/opencode/plugin.ts` 中，找到 `yunqudev_e2e_report` 工具定义（约第 225-239 行），在其 `}),` 之后、最后的 `},`（tool 对象闭合）之前插入：

```typescript
      yunqudev_review_threads: tool({
        description:
          '获取 MR 评审评论。拉取当前 MR 中所有未 resolved 的 code review threads（结构化 JSON），用于分析评审意见。返回 { ok, mr, threads[], total, unresolved }。',
        args: {
          tbId: tool.schema.string(),
        },
        async execute(args) {
          return fmt(await run('getMrThreads.js', ['--tb-id', args.tbId]))
        },
      }),
      yunqudev_reply_thread: tool({
        description:
          '回复 MR 评审评论。在指定 discussion thread 下发表评论，可选 resolve 该 thread，可选先 push 代码（修复场景）。resolve 默认 true，push 默认 false。',
        args: {
          tbId: tool.schema.string(),
          discussionId: tool.schema.string(),
          body: tool.schema.string(),
          resolve: tool.schema.boolean().optional(),
          push: tool.schema.boolean().optional(),
        },
        async execute(args) {
          const cmd = [
            '--tb-id', args.tbId,
            '--discussion-id', args.discussionId,
            '--body', args.body,
          ]
          if (args.resolve !== false) cmd.push('--resolve')
          if (args.push) cmd.push('--push')
          return fmt(await run('replyMrThread.js', cmd))
        },
      }),
```

- [ ] **Step 2: 类型检查**

Run: `pnpm --filter @yq-workflow/yunqudev exec tsc --noEmit`
Expected: PASS

- [ ] **Step 3: 构建 opencode target**

Run: `pnpm --filter @yq-workflow/yunqudev exec node scripts/build.ts -- --target opencode`
Expected: 输出含 `getMrThreads.js`、`replyMrThread.js`、`plugin.js`

- [ ] **Step 4: Commit**

```bash
git add apps/yunqudev/opencode/plugin.ts
git commit -m "feat(yunqudev): register yunqudev_review_threads and yunqudev_reply_thread tools"
```

---

### Task 8: review-mr skill 定义

**Files:**
- Create: `apps/yunqudev/skills/review-mr/SKILL.md`

- [ ] **Step 1: 创建 skill 目录和 SKILL.md**

创建 `apps/yunqudev/skills/review-mr/SKILL.md`：

```markdown
---
name: review-mr
description: 处理 MR 评审评论。用户说「处理评审」「处理 review」「MR 评论」「code review 评论」「评审意见」时加载。拉取 MR threads → 分析合理性 → 用户确认 → 修复/反驳 → 回复+resolve。
---

## 何时使用

用户说「处理评审」「处理 review」「MR 评论」「code review 评论」「评审意见」时加载本 skill。需已通过 `yunqudev_post` 创建 MR（有 `mr.json`）。

## 前提

- 已完成 `yunqudev_post`，`mr.json` 存在（含 iid）
- 已登录 GitLab（`yunqudev_login_gitlab`）
- MR 上已有评审评论（GitLab code review）

## 完整流程

### 1. 拉取评审 threads

调 `yunqudev_review_threads(tbId)` 获取所有 unresolved threads。

- 若返回 `total: 0` → 告知用户"暂无未处理的评审评论"
- 若返回 `code: 1` 且 message 含"未找到 MR" → 提示先调 `yunqudev_post`

### 2. 逐条分析

对每个 thread，**结合代码上下文**分析：

1. 读取 thread 指向的文件和行号（`file` + `line` 字段）
2. 读取周围代码理解上下文
3. 判断评审意见是否合理

输出分析报告（表格）：

| # | 评论者 | 意见摘要 | 判定 | 方案/反驳理由 |
|---|--------|----------|------|---------------|
| 1 | 张三   | useMemo 优化 | ✅合理 | 包裹 useMemo，避免重渲染 |
| 2 | 李四   | 改用 class | ❌不合理 | 项目约定全函数组件 |

### 3. 询问用户

> "以上是所有评审评论的分析。你想处理哪些？（输入编号，或「全部」）"

### 4. 执行修复（合理的）

对用户选择中标记为 ✅合理 的：

1. **修改代码** — 按 analysis 中的方案逐条修改
2. **提交** — 调 `yunqudev_commit(tbId, { subject, body })` 提交
3. **获取 commit-id** — 运行 `git rev-parse --short HEAD` 获取短 commit hash
4. **回复+resolve+push** — 对每条调：
   ```
   yunqudev_reply_thread(tbId, discussionId, `已在 ${commitId} 中修复`, { resolve: true, push: true })
   ```

### 5. 执行反驳（不合理的）

对用户选择中标记为 ❌不合理 的：

1. **生成反驳文案** — 有理有据，引用代码上下文说明为什么不采纳
2. **展示给用户确认** — "以下反驳文案是否合适？"
3. **回复+resolve** — 确认后调：
   ```
   yunqudev_reply_thread(tbId, discussionId, "反驳文案...", { resolve: true })
   ```

### 6. 总结

所有处理完成后，输出总结：

> ✅ 已处理 N 条评审评论：
> - 修复 X 条（commit abc1234）
> - 回复 Y 条
> - 全部已 resolve
```

- [ ] **Step 2: Commit**

```bash
git add apps/yunqudev/skills/review-mr/SKILL.md
git commit -m "feat(yunqudev): add review-mr skill for MR thread analysis and handling"
```

---

### Task 9: 全量验证

**Files:**
- None（验证步骤）

- [ ] **Step 1: 类型检查（全包）**

Run: `pnpm typecheck`
Expected: PASS（无错误）

- [ ] **Step 2: 全量测试**

Run: `pnpm test`
Expected: PASS（含新增的 filterThreads.test.ts 6 个测试）

- [ ] **Step 3: Lint**

Run: `pnpm lint`
Expected: PASS

- [ ] **Step 4: 格式化**

Run: `pnpm format`
Expected: 无格式错误

- [ ] **Step 5: 完整构建**

Run: `pnpm build`
Expected: PASS，dist/ 产物含 `getMrThreads.js`、`replyMrThread.js`、`plugin.js`（含新工具）、`skills/review-mr/SKILL.md`

- [ ] **Step 6: 最终提交（如有格式化改动）**

```bash
git add -A
git commit -m "style: format new MR review threads feature files" || echo "no formatting changes"
```
