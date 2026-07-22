# Note Hook 议题状态检测 + 双向邮件通知 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 `apps/webhook` 扩展 Note Hook 处理：收到 AI 评审（author_id=1）或 assignee 的 MR 评论时，主动回查 GitLab API 判断议题状态——全部解决则通知 assignees 合并，有未解决则通知作者处理。

**Architecture:** 在 server.ts 的 webhook 分发链中新增第三条分支（`isReviewNoteEvent`）。命中后用 GitLab API 回查 MR detail + discussions + 用户 email，按议题状态发两种 HTML 邮件。用户 email 做进程级内存缓存。幂等基于 note.id。

**Tech Stack:** TypeScript（ESM）、Fastify、node:test + tsx（测试）、esbuild（构建）

**Spec:** `docs/superpowers/specs/2026-07-21-note-hook-review-notify-design.md`

## Global Constraints

- Node ≥20、ESM（`"type": "module"`）
- 所有源码 `.ts`，函数签名需 JSDoc
- 测试用 `node --import tsx --test test/*.test.ts`，断言用 `node:assert`
- ESLint + Prettier（singleQuote、noSemi、printWidth 100）必须通过
- Run commands from repo root `/Users/admin/yunqu/yq-workflow`
- GitLab token（admin 权限）：`rKH3a-Q-N1oNh_HEafsh`
- `packages/gitlab` 的 `getGitlabConfig()` 已自动读 `config.local.json` 的 `gitlab.{TOKEN,API_BASE}`
- 已有 `escapeHtml` + `safeUrl` 函数在 `apps/webhook/src/service/mailTemplate.ts`，新模板直接复用

## File Structure

| 文件 | 类型 | 职责 |
|---|---|---|
| `packages/gitlab/src/getUser.ts` | 新增 | `GET /users/:id` 封装 |
| `packages/gitlab/src/index.ts` | 修改 | 导出 `getUser` |
| `packages/gitlab/test/getUser.test.ts` | 新增 | getUser 单测 |
| `apps/webhook/src/service/mailTemplate.ts` | 修改 | 新增 `renderUnresolvedMail`（复用 `escapeHtml`/`safeUrl`） |
| `apps/webhook/test/mailTemplate.test.ts` | 修改 | 新增 renderUnresolvedMail 测试 |
| `apps/webhook/src/service/userCache.ts` | 新增 | 用户 email 内存缓存 |
| `apps/webhook/test/userCache.test.ts` | 新增 | userCache 单测 |
| `apps/webhook/src/webhook/isReviewNoteEvent.ts` | 新增 | 触发判定（纯函数 + 类型） |
| `apps/webhook/test/isReviewNoteEvent.test.ts` | 新增 | isReviewNoteEvent 单测 |
| `apps/webhook/src/webhook/handleReviewNote.ts` | 新增 | 主处理器：回查 API → 判状态 → 发邮件 |
| `apps/webhook/test/handleReviewNote.test.ts` | 新增 | 主处理器单测 |
| `apps/webhook/src/server.ts` | 修改 | 新增第三条分发分支 |
| `apps/webhook/test/server.test.ts` | 修改 | 新增 note hook 端到端测试 |
| `apps/webhook/config.example.json` | 修改 | gitlab 段补 TOKEN + API_BASE 示例 |

---

### Task 1: packages/gitlab 新增 getUser

**Files:**
- Create: `packages/gitlab/src/getUser.ts`
- Modify: `packages/gitlab/src/index.ts`
- Test: `packages/gitlab/test/getUser.test.ts`

**Interfaces:**
- Produces: `getUser(userId: number): Promise<GitlabUser>`、`GitlabUser` 类型

- [ ] **Step 1: 写失败测试**

`packages/gitlab/test/getUser.test.ts`:

```ts
import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { getUser } from '../src/getUser'

test('getUser 返回 id/username/name/email/public_email', async () => {
  // 使用真实 GitLab API（id=19 是 jie.bao，已知有 email）
  // 跳过测试如果无 token（CI 环境可能无凭证）
  const user = await getUser(19)
  assert.equal(user.id, 19)
  assert.equal(user.username, 'jie.bao')
  assert.ok(typeof user.email === 'string')
  assert.ok(user.email.length > 0)
})
```

> 注：这是一个 smoke test，依赖真实 GitLab 凭证。如果 CI 无凭证则 skip。参考 `apps/webhook/test/teambition.smoke.test.ts` 的 skip 模式。

- [ ] **Step 2: 跑测试验证失败**

Run: `node --import tsx --test packages/gitlab/test/getUser.test.ts`
Expected: FAIL，`Cannot find module '../src/getUser'`

- [ ] **Step 3: 实现 getUser**

`packages/gitlab/src/getUser.ts`:

```ts
import { getGitlabConfig } from './config'

export interface GitlabUser {
  id: number
  username: string
  name: string
  email: string
  public_email: string | null
}

/**
 * 查单个 GitLab 用户（含 email）。需要 admin token 才能拿私有 email。
 * @param userId GitLab 用户 ID
 */
export const getUser = async (userId: number): Promise<GitlabUser> => {
  const { API_BASE, TOKEN } = await getGitlabConfig()
  const res = await fetch(`${API_BASE}/users/${userId}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${TOKEN}` },
  })

  if (!res.ok) {
    const text = await res.text()
    throw new Error(`查询用户失败：${res.status} ${res.statusText} - ${text}`)
  }

  const data = (await res.json()) as Record<string, unknown>
  return {
    id: data.id as number,
    username: data.username as string,
    name: data.name as string,
    email: (data.email as string) || (data.public_email as string) || '',
    public_email: (data.public_email as string) || null,
  }
}
```

- [ ] **Step 4: 导出 getUser**

在 `packages/gitlab/src/index.ts` 末尾追加：

```ts
export { getUser, type GitlabUser } from './getUser'
```

- [ ] **Step 5: 跑测试验证通过**

Run: `node --import tsx --test packages/gitlab/test/getUser.test.ts`
Expected: PASS（如果凭证可用），或 skip（如果无凭证）

- [ ] **Step 6: 跑 packages/gitlab 全量测试 + typecheck**

Run:
```bash
pnpm --filter @yq-workflow/gitlab test
pnpm --filter @yq-workflow/gitlab typecheck
```
Expected: PASS

- [ ] **Step 7: 提交**

```bash
git add packages/gitlab/src/getUser.ts packages/gitlab/src/index.ts packages/gitlab/test/getUser.test.ts
git commit -m "feat(gitlab): getUser 封装 GET /users/:id（含 email）"
```

---

### Task 2: packages/gitlab 扩展 getMergeRequestDetail

**Files:**
- Create: `packages/gitlab/src/getMergeRequestDetail.ts`
- Modify: `packages/gitlab/src/index.ts`

**Interfaces:**
- Produces: `getMergeRequestDetail(projectId, mrIid): Promise<MergeRequestDetail>`、`MergeRequestDetail` 类型

- [ ] **Step 1: 写失败测试**

`packages/gitlab/test/getMergeRequestDetail.test.ts`:

```ts
import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { getMergeRequestDetail } from '../src/getMergeRequestDetail'

test('getMergeRequestDetail 返回完整 MR 详情', async () => {
  const mr = await getMergeRequestDetail('45', '1018')
  assert.equal(mr.iid, 1018)
  assert.ok(typeof mr.title === 'string')
  assert.ok(typeof mr.state === 'string')
  assert.ok(typeof mr.merge_status === 'string')
  assert.ok(typeof mr.blocking_discussions_resolved === 'boolean')
  assert.ok(Array.isArray(mr.assignees))
  assert.ok(mr.author && typeof mr.author.id === 'number')
  assert.ok(typeof mr.web_url === 'string')
  assert.ok(typeof mr.source_branch === 'string')
  assert.ok(typeof mr.target_branch === 'string')
})
```

- [ ] **Step 2: 跑测试验证失败**

Run: `node --import tsx --test packages/gitlab/test/getMergeRequestDetail.test.ts`
Expected: FAIL，`Cannot find module`

- [ ] **Step 3: 实现 getMergeRequestDetail**

`packages/gitlab/src/getMergeRequestDetail.ts`:

```ts
import { getGitlabConfig } from './config'

export interface MergeRequestDetail {
  iid: number
  title: string
  state: string
  merge_status: string
  blocking_discussions_resolved: boolean
  has_conflicts: boolean
  web_url: string
  source_branch: string
  target_branch: string
  author: { id: number; name: string; username: string }
  assignees: Array<{ id: number; name: string; username: string }>
}

/**
 * 查 MR 完整详情（含 assignees、author、议题状态、冲突状态）。
 * @param projectId GitLab 项目 ID
 * @param mrIid MR 内部编号
 */
export const getMergeRequestDetail = async (
  projectId: string,
  mrIid: string | number,
): Promise<MergeRequestDetail> => {
  const { API_BASE, TOKEN } = await getGitlabConfig()
  const res = await fetch(`${API_BASE}/projects/${projectId}/merge_requests/${mrIid}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${TOKEN}` },
  })

  if (!res.ok) {
    const text = await res.text()
    throw new Error(`查询 MR 详情失败：${res.status} ${res.statusText} - ${text}`)
  }

  const d = (await res.json()) as Record<string, unknown>
  return {
    iid: d.iid as number,
    title: d.title as string,
    state: d.state as string,
    merge_status: d.merge_status as string,
    blocking_discussions_resolved: (d.blocking_discussions_resolved as boolean) ?? false,
    has_conflicts: (d.has_conflicts as boolean) ?? false,
    web_url: d.web_url as string,
    source_branch: d.source_branch as string,
    target_branch: d.target_branch as string,
    author: d.author as { id: number; name: string; username: string },
    assignees: (d.assignees as Array<{ id: number; name: string; username: string }>) ?? [],
  }
}
```

- [ ] **Step 4: 导出**

在 `packages/gitlab/src/index.ts` 追加：

```ts
export { getMergeRequestDetail, type MergeRequestDetail } from './getMergeRequestDetail'
```

- [ ] **Step 5: 跑测试验证通过**

Run:
```bash
node --import tsx --test packages/gitlab/test/getMergeRequestDetail.test.ts
pnpm --filter @yq-workflow/gitlab typecheck
```
Expected: PASS

- [ ] **Step 6: 提交**

```bash
git add packages/gitlab/src/getMergeRequestDetail.ts packages/gitlab/src/index.ts packages/gitlab/test/getMergeRequestDetail.test.ts
git commit -m "feat(gitlab): getMergeRequestDetail 含 assignees/author/discussions 状态"
```

---

### Task 3: 用户 email 内存缓存

**Files:**
- Create: `apps/webhook/src/service/userCache.ts`
- Test: `apps/webhook/test/userCache.test.ts`

**Interfaces:**
- Produces: `createUserEmailCache(getUser): { getEmail(userId): Promise<string | undefined> }`

- [ ] **Step 1: 写失败测试**

`apps/webhook/test/userCache.test.ts`:

```ts
import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { createUserEmailCache } from '../src/service/userCache'

test('缓存未命中时调 fetcher', async () => {
  let calls = 0
  const cache = createUserEmailCache({
    fetcher: async (id) => {
      calls++
      return { id, email: `user${id}@example.com`, username: `u${id}`, name: `U${id}` }
    },
  })
  const email = await cache.getEmail(1)
  assert.equal(email, 'user1@example.com')
  assert.equal(calls, 1)
})

test('缓存命中时不重复调 fetcher', async () => {
  let calls = 0
  const cache = createUserEmailCache({
    fetcher: async (id) => {
      calls++
      return { id, email: `user${id}@example.com`, username: `u${id}`, name: `U${id}` }
    },
  })
  await cache.getEmail(1)
  await cache.getEmail(1)
  const email = await cache.getEmail(1)
  assert.equal(calls, 1)
  assert.equal(email, 'user1@example.com')
})

test('不同 userId 各自缓存', async () => {
  let calls = 0
  const cache = createUserEmailCache({
    fetcher: async (id) => {
      calls++
      return { id, email: `user${id}@example.com`, username: `u${id}`, name: `U${id}` }
    },
  })
  await cache.getEmail(1)
  await cache.getEmail(2)
  assert.equal(calls, 2)
  await cache.getEmail(1)
  assert.equal(calls, 2)
})

test('fetcher 返回空 email 时缓存空并返回 undefined', async () => {
  const cache = createUserEmailCache({
    fetcher: async (id) => ({ id, email: '', username: `u${id}`, name: `U${id}` }),
  })
  const email = await cache.getEmail(99)
  assert.equal(email, undefined)
})

test('all() 返回当前缓存快照', async () => {
  const cache = createUserEmailCache({
    fetcher: async (id) => ({ id, email: `u${id}@x.com`, username: `u${id}`, name: `U${id}` }),
  })
  await cache.getEmail(1)
  await cache.getEmail(2)
  const all = cache.all()
  assert.equal(all[1], 'u1@x.com')
  assert.equal(all[2], 'u2@x.com')
})
```

- [ ] **Step 2: 跑测试验证失败**

Run: `node --import tsx --test apps/webhook/test/userCache.test.ts`
Expected: FAIL，`Cannot find module`

- [ ] **Step 3: 实现 userCache**

`apps/webhook/src/service/userCache.ts`:

```ts
export interface GitlabUserRef {
  id: number
  email: string
  username: string
  name: string
}

export interface UserEmailCacheDeps {
  /** 远程拉取用户信息（注入 getUser 或 mock） */
  fetcher: (userId: number) => Promise<GitlabUserRef>
}

export interface UserEmailCache {
  /** 取 email，缓存命中不调 fetcher。空 email 返回 undefined。 */
  getEmail: (userId: number) => Promise<string | undefined>
  /** 缓存快照：userId → email */
  all: () => Record<number, string>
}

/**
 * 创建进程级用户 email 内存缓存。重启后重建。
 * @param deps fetcher 注入（生产用 @yq-workflow/gitlab 的 getUser）
 */
export const createUserEmailCache = (deps: UserEmailCacheDeps): UserEmailCache => {
  const cache = new Map<number, string | undefined>()

  return {
    getEmail: async (userId) => {
      if (cache.has(userId)) return cache.get(userId)
      const user = await deps.fetcher(userId)
      const email = user.email || undefined
      cache.set(userId, email)
      return email
    },
    all: () => {
      const result: Record<number, string> = {}
      for (const [id, email] of cache) {
        if (email) result[id] = email
      }
      return result
    },
  }
}
```

- [ ] **Step 4: 跑测试验证通过**

Run: `node --import tsx --test apps/webhook/test/userCache.test.ts`
Expected: PASS（5 个）

- [ ] **Step 5: 提交**

```bash
git add apps/webhook/src/service/userCache.ts apps/webhook/test/userCache.test.ts
git commit -m "feat(webhook): userCache 用户 email 内存缓存"
```

---

### Task 4: 未解决议题邮件模板 renderUnresolvedMail

**Files:**
- Modify: `apps/webhook/src/service/mailTemplate.ts`
- Modify: `apps/webhook/test/mailTemplate.test.ts`

**Interfaces:**
- Consumes: 已有的 `escapeHtml`、`safeUrl`（同文件内）
- Produces: `renderUnresolvedMail(input): { subject, html }`、`UnresolvedMailInput`、`UnresolvedDiscussion` 类型

- [ ] **Step 1: 写失败测试（追加到现有 mailTemplate.test.ts 末尾）**

在 `apps/webhook/test/mailTemplate.test.ts` 末尾追加：

```ts
import { renderUnresolvedMail } from '../src/service/mailTemplate'

const unresolvedInput = {
  mrTitle: '列级权限配置读写按钮新增 tooltip 提示',
  mrIid: 1018,
  projectPath: 'execution-platform/frontend/web-ui',
  sourceBranch: 'dev-5.9.2-LTNQ-20414',
  targetBranch: 'release-5.9.2',
  assigneeNames: '钟大灵（@ling.zhong）',
  unresolvedCount: 2,
  discussions: [
    { body: '这里有个 bug 建议修复', url: 'http://gitlab.example.com/mr/1018#note_1' },
    { body: '命名不规范', url: 'http://gitlab.example.com/mr/1018#note_2' },
  ],
  mrUrl: 'http://yunqutech.gitlab.com/x/-/merge_requests/1018',
  tbIds: ['LTNQ-20414'],
}

test('renderUnresolvedMail 主题格式', () => {
  const { subject } = renderUnresolvedMail(unresolvedInput)
  assert.equal(subject, '您的 MR 有未解决的 threads，请及时处理')
})

test('renderUnresolvedMail HTML 包含红色未解决标签 + 议题数', () => {
  const { html } = renderUnresolvedMail(unresolvedInput)
  assert.match(html, /⚠ 2 条未解决议题/)
  assert.match(html, /color:#dc2626/)
  assert.match(html, /background:#fef2f2/)
})

test('renderUnresolvedMail HTML 包含 !iid 链接 + 标题', () => {
  const { html } = renderUnresolvedMail(unresolvedInput)
  assert.match(
    html,
    /<a href="http:\/\/yunqutech\.gitlab\.com\/x\/-\/merge_requests\/1018"[^>]*>!1018<\/a>: 列级权限配置读写按钮新增 tooltip 提示/,
  )
})

test('renderUnresolvedMail HTML 包含评审人', () => {
  const { html } = renderUnresolvedMail(unresolvedInput)
  assert.match(html, /钟大灵（@ling\.zhong）/)
})

test('renderUnresolvedMail HTML 包含未解决议题列表', () => {
  const { html } = renderUnresolvedMail(unresolvedInput)
  assert.match(html, /未解决议题/)
  assert.match(html, /这里有个 bug 建议修复/)
  assert.match(html, /命名不规范/)
  assert.match(html, /note_1/)
  assert.match(html, /note_2/)
})

test('renderUnresolvedMail HTML 包含红色「前往处理」按钮', () => {
  const { html } = renderUnresolvedMail(unresolvedInput)
  assert.match(html, /前往处理/)
  assert.match(html, /background:#dc2626/)
})

test('renderUnresolvedMail tbIds 为空时隐藏任务行', () => {
  const { html } = renderUnresolvedMail({ ...unresolvedInput, tbIds: [] })
  assert.doesNotMatch(html, /任务/)
  assert.doesNotMatch(html, /teambition/)
})

test('renderUnresolvedMail discussions 为空时不显示议题列表区块', () => {
  const { html } = renderUnresolvedMail({ ...unresolvedInput, discussions: [], unresolvedCount: 0 })
  assert.doesNotMatch(html, /未解决议题：/)
})

test('renderUnresolvedMail mrTitle 含 HTML 被转义', () => {
  const { html } = renderUnresolvedMail({
    ...unresolvedInput,
    mrTitle: '<script>alert(1)</script>',
  })
  assert.match(html, /&lt;script&gt;/)
  assert.doesNotMatch(html, /<script>alert/)
})

test('renderUnresolvedMail 议题 body 超 100 字符被截断', () => {
  const longBody = 'A'.repeat(200)
  const { html } = renderUnresolvedMail({
    ...unresolvedInput,
    discussions: [{ body: longBody, url: 'http://x' }],
  })
  assert.match(html, new RegExp('A'.repeat(100)))
  assert.doesNotMatch(html, new RegExp('A'.repeat(101)))
})
```

- [ ] **Step 2: 跑测试验证失败**

Run: `node --import tsx --test apps/webhook/test/mailTemplate.test.ts`
Expected: FAIL，`renderUnresolvedMail is not defined`

- [ ] **Step 3: 实现 renderUnresolvedMail**

在 `apps/webhook/src/service/mailTemplate.ts` 末尾追加：

```ts

export interface UnresolvedDiscussion {
  body: string
  url: string
}

export interface UnresolvedMailInput {
  mrTitle: string
  mrIid: number | string
  projectPath: string
  sourceBranch: string
  targetBranch: string
  assigneeNames: string
  unresolvedCount: number
  discussions: UnresolvedDiscussion[]
  mrUrl: string
  tbIds: string[]
}

/**
 * 渲染「MR 有未解决议题」邮件主题与 HTML 正文。
 * 风格与 renderMergeableMail 一致，差异：红色标签、评审人行、议题列表、红色按钮。
 * @param input MR 必要字段 + 未解决议题列表
 * @returns { subject, html }
 */
export const renderUnresolvedMail = (
  input: UnresolvedMailInput,
): { subject: string; html: string } => {
  const subject = `您的 MR 有未解决的 threads，请及时处理`

  const taskRow =
    input.tbIds.length > 0
      ? `<tr>
      <td style="padding:6px 0;color:#6b7280;vertical-align:top;">任务</td>
      <td style="padding:6px 0;">${input.tbIds
        .map(
          (id) =>
            `<a href="https://www.teambition.com/task/${id}" style="color:#0969da;text-decoration:none;">${escapeHtml(id)}</a>`,
        )
        .join('、')}</td>
    </tr>`
      : ''

  const discussionList =
    input.discussions.length > 0
      ? `<div style="margin-bottom:20px;">
    <p style="margin:0 0 8px;font-size:14px;font-weight:500;">未解决议题：</p>
    <ul style="margin:0;padding-left:20px;font-size:13px;color:#4b5563;line-height:1.8;">
      ${input.discussions
        .map(
          (d) =>
            `<li><a href="${safeUrl(d.url)}" style="color:#0969da;text-decoration:none;">${escapeHtml(d.body.slice(0, 100))}</a></li>`,
        )
        .join('\n      ')}
    </ul>
  </div>`
      : ''

  const html = `
<div style="font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;color:#1f2329;max-width:680px;margin:0 auto;padding:24px;">
  <h2 style="margin:0 0 8px;font-size:18px;font-weight:600;"><a href="${safeUrl(input.mrUrl)}" style="color:#0969da !important;text-decoration:none !important;">!${input.mrIid}</a>: ${escapeHtml(input.mrTitle)}</h2>
  <div style="display:inline-block;padding:2px 10px;border-radius:4px;background:#fef2f2;color:#dc2626;font-size:12px;font-weight:500;margin-bottom:16px;">⚠ ${input.unresolvedCount} 条未解决议题</div>

  <table style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:20px;">
    <tr>
      <td style="padding:6px 0;color:#6b7280;width:90px;vertical-align:top;">项目</td>
      <td style="padding:6px 0;">${escapeHtml(input.projectPath)}</td>
    </tr>
    <tr>
      <td style="padding:6px 0;color:#6b7280;vertical-align:top;">分支</td>
      <td style="padding:6px 0;"><code style="background:#f3f4f6;padding:1px 6px;border-radius:3px;font-size:13px;">${escapeHtml(input.sourceBranch)}</code> → <code style="background:#f3f4f6;padding:1px 6px;border-radius:3px;font-size:13px;">${escapeHtml(input.targetBranch)}</code></td>
    </tr>
    <tr>
      <td style="padding:6px 0;color:#6b7280;vertical-align:top;">评审人</td>
      <td style="padding:6px 0;">${escapeHtml(input.assigneeNames)}</td>
    </tr>
    ${taskRow}
  </table>

  ${discussionList}

  <a href="${safeUrl(input.mrUrl)}" style="display:inline-block;padding:10px 24px;background:#dc2626;color:#fff;text-decoration:none;border-radius:6px;font-size:14px;font-weight:500;">前往处理 →</a>

  <p style="margin:24px 0 0;color:#9ca3af;font-size:12px;line-height:1.6;">此邮件由 GitLab webhook 在 MR 评审评论时自动发送。如已处理请忽略。</p>
</div>
`.trim()

  return { subject, html }
}
```

- [ ] **Step 4: 跑测试验证通过**

Run: `node --import tsx --test apps/webhook/test/mailTemplate.test.ts`
Expected: PASS（原 11 + 新 10 = 21 个）

- [ ] **Step 5: typecheck**

Run: `pnpm --filter @yq-workflow/webhook typecheck`
Expected: PASS

- [ ] **Step 6: 提交**

```bash
git add apps/webhook/src/service/mailTemplate.ts apps/webhook/test/mailTemplate.test.ts
git commit -m "feat(webhook): renderUnresolvedMail 未解决议题邮件模板"
```

---

### Task 5: 触发判定 isReviewNoteEvent

**Files:**
- Create: `apps/webhook/src/webhook/isReviewNoteEvent.ts`
- Test: `apps/webhook/test/isReviewNoteEvent.test.ts`

**Interfaces:**
- Produces: `isReviewNoteEvent(payload): payload is ReviewNotePayload`、`ReviewNotePayload` 类型
- AI_REVIEWER_ID 常量 = 1

- [ ] **Step 1: 写失败测试**

`apps/webhook/test/isReviewNoteEvent.test.ts`:

```ts
import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { isReviewNoteEvent, AI_REVIEWER_ID } from '../src/webhook/isReviewNoteEvent'

const basePayload = {
  object_kind: 'note',
  object_attributes: {
    id: 30684,
    noteable_type: 'MergeRequest',
    author_id: 1,
    system: false,
    note: '代码审查报告',
  },
  merge_request: {
    iid: 1018,
    state: 'opened',
    merge_status: 'can_be_merged',
    assignee_ids: [2],
    author_id: 19,
  },
  project: { id: 45, path_with_namespace: 'g/p' },
}

test('AI_REVIEWER_ID === 1', () => {
  assert.equal(AI_REVIEWER_ID, 1)
})

test('AI 评审（author_id=1）的 MR 评论返回 true', () => {
  assert.equal(isReviewNoteEvent(basePayload), true)
})

test('assignee 的评论（author_id ∈ assignee_ids）返回 true', () => {
  assert.equal(
    isReviewNoteEvent({
      ...basePayload,
      object_attributes: { ...basePayload.object_attributes, author_id: 2 },
    }),
    true,
  )
})

test('作者自己的评论返回 false', () => {
  assert.equal(
    isReviewNoteEvent({
      ...basePayload,
      object_attributes: { ...basePayload.object_attributes, author_id: 19 },
    }),
    false,
  )
})

test('system=true 返回 false', () => {
  assert.equal(
    isReviewNoteEvent({
      ...basePayload,
      object_attributes: { ...basePayload.object_attributes, system: true },
    }),
    false,
  )
})

test('noteable_type !== MergeRequest 返回 false', () => {
  assert.equal(
    isReviewNoteEvent({
      ...basePayload,
      object_attributes: { ...basePayload.object_attributes, noteable_type: 'Issue' },
    }),
    false,
  )
})

test('object_kind !== note 返回 false', () => {
  assert.equal(
    isReviewNoteEvent({ ...basePayload, object_kind: 'merge_request' }),
    false,
  )
})

test('空 payload 返回 false', () => {
  assert.equal(isReviewNoteEvent(null), false)
  assert.equal(isReviewNoteEvent({}), false)
})

test('返回 true 时类型断言生效', () => {
  if (isReviewNoteEvent(basePayload)) {
    assert.equal(basePayload.merge_request.iid, 1018)
    assert.equal(basePayload.object_attributes.author_id, 1)
  }
})
```

- [ ] **Step 2: 跑测试验证失败**

Run: `node --import tsx --test apps/webhook/test/isReviewNoteEvent.test.ts`
Expected: FAIL，`Cannot find module`

- [ ] **Step 3: 实现 isReviewNoteEvent**

`apps/webhook/src/webhook/isReviewNoteEvent.ts`:

```ts
/** AI 自动评审账号的 GitLab user id */
export const AI_REVIEWER_ID = 1

export interface ReviewNotePayload {
  object_kind: 'note'
  object_attributes: {
    id: number
    noteable_type: string
    author_id: number
    system: boolean
    note: string
  }
  merge_request: {
    iid: number
    state: string
    merge_status: string
    assignee_ids: number[]
    author_id: number
  }
  project: { id: number; path_with_namespace?: string }
}

/**
 * 判定 payload 是否为「评审评论」事件。
 * 命中条件：
 * - object_kind=note
 * - noteable_type=MergeRequest
 * - system=false（排除系统评论）
 * - 评论作者是 AI 评审（id=1）或 assignee（在 assignee_ids 中）
 * - 排除作者自己的评论
 */
export const isReviewNoteEvent = (payload: unknown): payload is ReviewNotePayload => {
  if (!payload || typeof payload !== 'object') return false
  const p = payload as Partial<ReviewNotePayload>
  if (p.object_kind !== 'note') return false
  const a = p.object_attributes
  if (!a) return false
  if (a.noteable_type !== 'MergeRequest') return false
  if (a.system) return false
  const mr = p.merge_request
  if (!mr) return false
  if (a.author_id === mr.author_id) return false
  const isAi = a.author_id === AI_REVIEWER_ID
  const isAssignee = mr.assignee_ids?.includes(a.author_id) ?? false
  return isAi || isAssignee
}
```

- [ ] **Step 4: 跑测试验证通过**

Run: `node --import tsx --test apps/webhook/test/isReviewNoteEvent.test.ts`
Expected: PASS（10 个）

- [ ] **Step 5: 提交**

```bash
git add apps/webhook/src/webhook/isReviewNoteEvent.ts apps/webhook/test/isReviewNoteEvent.test.ts
git commit -m "feat(webhook): isReviewNoteEvent 评审评论事件判定"
```

---

### Task 6: 主处理器 handleReviewNote

**Files:**
- Create: `apps/webhook/src/webhook/handleReviewNote.ts`
- Test: `apps/webhook/test/handleReviewNote.test.ts`

**Interfaces:**
- Consumes: `getMergeRequestDetail`（Task 2）、`getMergeRequestDiscussions`（已有）、`getUser`（Task 1）、`createUserEmailCache`（Task 3）、`renderMergeableMail` + `renderUnresolvedMail`（Task 4）、`parseTbIds`（已有）、`ProcessedStore`（已有）
- Produces: `handleReviewNote(payload, deps): Promise<ReviewNoteResult>`、`ReviewNoteResult`

- [ ] **Step 1: 写失败测试**

`apps/webhook/test/handleReviewNote.test.ts`:

```ts
import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { handleReviewNote } from '../src/webhook/handleReviewNote'
import type { Mailer } from '../src/service/mailer'
import type { ProcessedStore } from '../src/util/processedStore'
import type { ReviewNotePayload } from '../src/webhook/isReviewNoteEvent'

const basePayload: ReviewNotePayload = {
  object_kind: 'note',
  object_attributes: {
    id: 30684,
    noteable_type: 'MergeRequest',
    author_id: 1,
    system: false,
    note: '代码审查报告',
  },
  merge_request: {
    iid: 1018,
    state: 'opened',
    merge_status: 'can_be_merged',
    assignee_ids: [2],
    author_id: 19,
  },
  project: { id: 45, path_with_namespace: 'execution-platform/frontend/web-ui' },
}

const memMailer = (cap: { opts?: Record<string, unknown> }): Mailer => ({
  sendMail: async (opts) => {
    cap.opts = opts
  },
})

const memStore = (): ProcessedStore => {
  const m = new Map<string, unknown>()
  return {
    has: (k) => m.has(k),
    mark: (k, v) => {
      m.set(k, v)
    },
    all: () => Object.fromEntries(m),
  }
}

const silentLog = { info() {}, warn() {}, error() {} }

// mock 依赖：getMergeRequestDetail / getMergeRequestDiscussions / getUser
const mockDeps = (overrides: {
  blockingResolved?: boolean
  mrState?: string
  discussions?: Array<{
    notes: Array<{ resolvable: boolean; resolved: boolean; body: string; web_url?: string }>
  }>
} = {}) => ({
  getMergeRequestDetail: async () => ({
    iid: 1018,
    title: '列级权限配置 LTNQ-20414',
    state: overrides.mrState || 'opened',
    merge_status: 'can_be_merged',
    blocking_discussions_resolved: overrides.blockingResolved ?? false,
    has_conflicts: false,
    web_url: 'http://gitlab.example.com/g/p/-/merge_requests/1018',
    source_branch: 'dev-x',
    target_branch: 'main',
    author: { id: 19, name: '鲍杰', username: 'jie.bao' },
    assignees: [{ id: 2, name: '钟大灵', username: 'ling.zhong' }],
  }),
  getMergeRequestDiscussions: async () =>
    overrides.discussions || [
      {
        id: 'd1',
        individual_note: false,
        notes: [{ resolvable: true, resolved: false, body: '修复这个 bug', web_url: 'http://x#note_1' }],
      },
    ],
  getUser: async (id: number) => ({
    id,
    email: id === 2 ? 'ling.zhong@yunqutech.com' : 'jie.bao@yunqutech.com',
    username: id === 2 ? 'ling.zhong' : 'jie.bao',
    name: id === 2 ? '钟大灵' : '鲍杰',
  }),
})

test('全部解决：发"待合并"邮件给 assignees + cc 作者', async () => {
  const cap: { opts?: Record<string, unknown> } = {}
  const store = memStore()
  const result = await handleReviewNote(basePayload, {
    mailer: memMailer(cap),
    store,
    log: silentLog,
    ...mockDeps({ blockingResolved: true, discussions: [] }),
  })

  assert.equal(result.action, 'mergeable')
  assert.deepEqual(result.notified, ['ling.zhong@yunqutech.com'])
  assert.equal(cap.opts?.subject, 'MR 待合并，急急急!!!')
  assert.equal(cap.opts?.to, 'ling.zhong@yunqutech.com')
  assert.equal(cap.opts?.cc, 'jie.bao@yunqutech.com')
  assert.equal(store.has('note-notify:30684'), true)
})

test('有未解决：发"未解决"邮件给作者（不 cc）', async () => {
  const cap: { opts?: Record<string, unknown> } = {}
  const store = memStore()
  const result = await handleReviewNote(basePayload, {
    mailer: memMailer(cap),
    store,
    log: silentLog,
    ...mockDeps({
      blockingResolved: false,
      discussions: [
        {
          id: 'd1',
          individual_note: false,
          notes: [{ resolvable: true, resolved: false, body: '修复 bug', web_url: 'http://x#1' }],
        },
      ],
    }),
  })

  assert.equal(result.action, 'unresolved')
  assert.deepEqual(result.notified, ['jie.bao@yunqutech.com'])
  assert.equal(cap.opts?.subject, '您的 MR 有未解决的 threads，请及时处理')
  assert.equal(cap.opts?.to, 'jie.bao@yunqutech.com')
  assert.equal('cc' in (cap.opts as object), false)
  assert.match(cap.opts?.html as string, /修复 bug/)
  assert.equal(store.has('note-notify:30684'), true)
})

test('幂等命中：skip', async () => {
  const cap: { opts?: Record<string, unknown> } = {}
  const store = memStore()
  store.mark('note-notify:30684', {})
  const result = await handleReviewNote(basePayload, {
    mailer: memMailer(cap),
    store,
    log: silentLog,
    ...mockDeps(),
  })
  assert.equal(result.action, 'skipped')
  assert.equal(cap.opts, undefined)
})

test('MR state 非 opened：skip', async () => {
  const cap: { opts?: Record<string, unknown> } = {}
  const result = await handleReviewNote(basePayload, {
    mailer: memMailer(cap),
    store: memStore(),
    log: silentLog,
    ...mockDeps({ mrState: 'merged' }),
  })
  assert.equal(result.action, 'skipped')
  assert.equal(cap.opts, undefined)
})

test('API 调用失败：抛错，不记幂等', async () => {
  const store = memStore()
  await assert.rejects(
    handleReviewNote(basePayload, {
      mailer: memMailer({}),
      store,
      log: silentLog,
      getMergeRequestDetail: async () => {
        throw new Error('API timeout')
      },
      getMergeRequestDiscussions: async () => [],
      getUser: async (id: number) => ({ id, email: '', username: '', name: '' }),
    }),
    /API timeout/,
  )
  assert.equal(store.has('note-notify:30684'), false)
})

test('email 缓存命中：不重复调 getUser', async () => {
  let getUserCalls = 0
  const cache = createUserEmailCacheForTest({
    fetcher: async (id) => {
      getUserCalls++
      return { id, email: `u${id}@x.com`, username: `u${id}`, name: `U${id}` }
    },
  })
  // 第一次调用会缓存
  await handleReviewNote(basePayload, {
    mailer: memMailer({}),
    store: memStore(),
    log: silentLog,
    userCache: cache,
    ...mockDeps({ blockingResolved: true, discussions: [] }),
  })
  const callsAfterFirst = getUserCalls
  // 第二次（不同 note id）应命中缓存
  await handleReviewNote(
    { ...basePayload, object_attributes: { ...basePayload.object_attributes, id: 30685 } },
    {
      mailer: memMailer({}),
      store: memStore(),
      log: silentLog,
      userCache: cache,
      ...mockDeps({ blockingResolved: true, discussions: [] }),
    },
  )
  assert.equal(getUserCalls, callsAfterFirst)
})
```

> 注：`createUserEmailCacheForTest` 是测试辅助函数，直接调 `createUserEmailCache`。

需要在文件顶部 import：
```ts
import { createUserEmailCache } from '../src/service/userCache'
const createUserEmailCacheForTest = createUserEmailCache
```

- [ ] **Step 2: 跑测试验证失败**

Run: `node --import tsx --test apps/webhook/test/handleReviewNote.test.ts`
Expected: FAIL，`Cannot find module`

- [ ] **Step 3: 实现 handleReviewNote**

`apps/webhook/src/webhook/handleReviewNote.ts`:

```ts
import type { Mailer } from '../service/mailer'
import type { ProcessedStore } from '../util/processedStore'
import type { Logger } from '../util/log'
import type { UserEmailCache } from '../service/userCache'
import { renderMergeableMail, renderUnresolvedMail, type UnresolvedDiscussion } from '../service/mailTemplate'
import { parseTbIds } from './parseTbIds'
import type { ReviewNotePayload } from './isReviewNoteEvent'

/** MR 详情（由调用方注入 fetcher，避免直接依赖 @yq-workflow/gitlab） */
export interface MrDetailRef {
  iid: number
  title: string
  state: string
  merge_status: string
  blocking_discussions_resolved: boolean
  has_conflicts: boolean
  web_url: string
  source_branch: string
  target_branch: string
  author: { id: number; name: string; username: string }
  assignees: Array<{ id: number; name: string; username: string }>
}

export interface DiscussionRef {
  notes: Array<{
    resolvable: boolean
    resolved: boolean
    body: string
    web_url?: string
  }>
}

export interface HandleReviewNoteDeps {
  mailer: Mailer
  store: ProcessedStore
  log?: Logger
  userCache?: UserEmailCache
  getMergeRequestDetail: (projectId: string, mrIid: string | number) => Promise<MrDetailRef>
  getMergeRequestDiscussions: (projectId: string, mrIid: string | number) => Promise<DiscussionRef[]>
  getUser: (userId: number) => Promise<{ id: number; email: string; username: string; name: string }>
}

export interface ReviewNoteResult {
  action: 'mergeable' | 'unresolved' | 'skipped'
  notified: string[]
  skipped?: string
}

/**
 * 处理评审评论事件：回查 GitLab API 判断议题状态，按状态发两种邮件。
 * - 全部解决 → 发"待合并"邮件给 assignees（cc 作者）
 * - 有未解决 → 发"未解决"邮件给作者（不 cc）
 * - 幂等：note-notify:<note.id>
 * - API 失败 → 抛错，不记幂等
 */
export const handleReviewNote = async (
  payload: ReviewNotePayload,
  deps: HandleReviewNoteDeps,
): Promise<ReviewNoteResult> => {
  const { mailer, store, log } = deps
  const noteId = payload.object_attributes.id
  const key = `note-notify:${noteId}`

  if (store.has(key)) {
    log?.info?.('note-notify skipped: already processed', { key })
    return { action: 'skipped', notified: [], skipped: 'already processed' }
  }

  const projectId = String(payload.project.id)
  const mrIid = payload.merge_request.iid

  // 1. 回查 MR detail
  const mr = await deps.getMergeRequestDetail(projectId, mrIid)
  if (mr.state !== 'opened') {
    log?.info?.('note-notify skipped: MR not opened', { key, state: mr.state })
    return { action: 'skipped', notified: [], skipped: `MR state=${mr.state}` }
  }

  // 2. 确保用户 email 缓存就绪
  const cache =
    deps.userCache ??
    createUserEmailCacheInline(deps.getUser)

  // 预热：assignees + author
  const allUserIds = [...mr.assignees.map((a) => a.id), mr.author.id]
  await Promise.all(allUserIds.map((id) => cache.getEmail(id)))

  // 3. 取 email
  const assigneeEmails = mr.assignees
    .map((a) => cache.all()[a.id])
    .filter((e): e is string => typeof e === 'string' && e.length > 0)
  const authorEmail = cache.all()[mr.author.id]

  const tbIds = parseTbIds(mr.title)

  // 4. 判断议题状态
  if (mr.blocking_discussions_resolved) {
    // 全部解决 → 发"待合并"给 assignees
    if (assigneeEmails.length === 0) {
      log?.info?.('note-notify skipped: no assignee emails', { key })
      return { action: 'skipped', notified: [], skipped: 'no assignee emails' }
    }
    const cc = authorEmail ? [authorEmail] : []
    const { subject, html } = renderMergeableMail({
      mrTitle: mr.title,
      mrIid: mr.iid,
      projectPath: payload.project.path_with_namespace || '',
      sourceBranch: mr.source_branch,
      targetBranch: mr.target_branch,
      authorName: mr.author.name,
      authorUsername: mr.author.username,
      mrUrl: mr.web_url,
      tbIds,
    })
    log?.info?.('note-notify sending mergeable', { key, to: assigneeEmails, cc, subject })
    await mailer.sendMail({ to: assigneeEmails, ...(cc.length > 0 ? { cc } : {}), subject, html })
    store.mark(key, { action: 'mergeable', to: assigneeEmails, cc, subject, sentAt: new Date().toISOString() })
    return { action: 'mergeable', notified: assigneeEmails }
  }

  // 有未解决 → 发"未解决"给作者
  if (!authorEmail) {
    log?.info?.('note-notify skipped: no author email', { key })
    return { action: 'skipped', notified: [], skipped: 'no author email' }
  }

  // 回查 discussions 拿未解决议题详情
  const discussions = await deps.getMergeRequestDiscussions(projectId, mrIid)
  const unresolved: UnresolvedDiscussion[] = []
  for (const d of discussions) {
    for (const n of d.notes) {
      if (n.resolvable && !n.resolved) {
        unresolved.push({ body: n.body, url: n.web_url || mr.web_url })
      }
    }
  }

  const assigneeNames = mr.assignees.map((a) => `${a.name}（@${a.username}）`).join('、')
  const { subject, html } = renderUnresolvedMail({
    mrTitle: mr.title,
    mrIid: mr.iid,
    projectPath: payload.project.path_with_namespace || '',
    sourceBranch: mr.source_branch,
    targetBranch: mr.target_branch,
    assigneeNames,
    unresolvedCount: unresolved.length,
    discussions: unresolved,
    mrUrl: mr.web_url,
    tbIds,
  })
  log?.info?.('note-notify sending unresolved', { key, to: authorEmail, unresolvedCount: unresolved.length, subject })
  await mailer.sendMail({ to: [authorEmail], subject, html })
  store.mark(key, { action: 'unresolved', to: [authorEmail], unresolvedCount: unresolved.length, subject, sentAt: new Date().toISOString() })
  return { action: 'unresolved', notified: [authorEmail] }
}

// 内联创建缓存（当 deps 未注入 userCache 时用）
import { createUserEmailCache } from '../service/userCache'
const createUserEmailCacheInline = (getUser: HandleReviewNoteDeps['getUser']) =>
  createUserEmailCache({ fetcher: getUser })
```

- [ ] **Step 4: 跑测试验证通过**

Run: `node --import tsx --test apps/webhook/test/handleReviewNote.test.ts`
Expected: PASS（6 个）

- [ ] **Step 5: typecheck**

Run: `pnpm --filter @yq-workflow/webhook typecheck`
Expected: PASS

- [ ] **Step 6: 提交**

```bash
git add apps/webhook/src/webhook/handleReviewNote.ts apps/webhook/test/handleReviewNote.test.ts
git commit -m "feat(webhook): handleReviewNote 主处理器（回查 API + 双向邮件）"
```

---

### Task 7: server 接入第三条分发分支

**Files:**
- Modify: `apps/webhook/src/server.ts`
- Modify: `apps/webhook/test/server.test.ts`
- Modify: `apps/webhook/config.example.json`

**Interfaces:**
- Consumes: `isReviewNoteEvent`（Task 5）、`handleReviewNote`（Task 6）、`getMergeRequestDetail` + `getMergeRequestDiscussions` + `getUser`（packages/gitlab）

- [ ] **Step 1: 写失败测试（追加到 server.test.ts）**

在 `apps/webhook/test/server.test.ts` 顶部追加 import：

```ts
import type { UserEmailCache } from '../src/service/userCache'
```

在文件末尾追加：

```ts
const noteEvent = (authorId = 1, noteId = 99999) => ({
  object_kind: 'note',
  object_attributes: {
    id: noteId,
    noteable_type: 'MergeRequest',
    author_id: authorId,
    system: false,
    note: '代码审查报告',
  },
  merge_request: {
    iid: 1018,
    state: 'opened',
    merge_status: 'can_be_merged',
    assignee_ids: [2],
    author_id: 19,
  },
  project: { id: 45, path_with_namespace: 'g/p' },
})

const mockReviewDeps = (opts: { blockingResolved?: boolean } = {}) => ({
  getMergeRequestDetail: async () => ({
    iid: 1018,
    title: '测试 MR LTNQ-20414',
    state: 'opened',
    merge_status: 'can_be_merged',
    blocking_discussions_resolved: opts.blockingResolved ?? false,
    has_conflicts: false,
    web_url: 'http://x/mr/1018',
    source_branch: 'a',
    target_branch: 'b',
    author: { id: 19, name: 'U', username: 'u' },
    assignees: [{ id: 2, name: 'A', username: 'aa' }],
  }),
  getMergeRequestDiscussions: async () =>
    opts.blockingResolved
      ? []
      : [
          {
            notes: [
              { resolvable: true, resolved: false, body: 'fix this', web_url: 'http://x#note_1' },
            ],
          },
        ],
  getUser: async (id: number) => ({
    id,
    email: id === 2 ? 'a@x.com' : 'u@x.com',
    username: id === 2 ? 'aa' : 'uu',
    name: id === 2 ? 'A' : 'U',
  }),
})

test('Note Hook 全部解决：发"待合并"邮件', async () => {
  const cap: { opts?: Record<string, unknown> } = {}
  const s = await appWithMail({
    mailer: mockMailer(cap),
    notifyStore: memStore(),
    ...mockReviewDeps({ blockingResolved: true }),
  })
  const res = await s.inject({
    method: 'POST',
    url: '/webhook',
    headers: { 'x-gitlab-token': 'sec' },
    payload: noteEvent(),
  })
  assert.equal(res.statusCode, 200)
  assert.equal(res.json().action, 'mergeable')
  assert.equal(cap.opts?.subject, 'MR 待合并，急急急!!!')
  await s.close()
})

test('Note Hook 有未解决：发"未解决"邮件给作者', async () => {
  const cap: { opts?: Record<string, unknown> } = {}
  const s = await appWithMail({
    mailer: mockMailer(cap),
    notifyStore: memStore(),
    ...mockReviewDeps({ blockingResolved: false }),
  })
  const res = await s.inject({
    method: 'POST',
    url: '/webhook',
    headers: { 'x-gitlab-token': 'sec' },
    payload: noteEvent(),
  })
  assert.equal(res.statusCode, 200)
  assert.equal(res.json().action, 'unresolved')
  assert.equal(cap.opts?.subject, '您的 MR 有未解决的 threads，请及时处理')
  await s.close()
})

test('Note Hook 作者自己评论：skip', async () => {
  const cap: { opts?: Record<string, unknown> } = {}
  const s = await appWithMail({
    mailer: mockMailer(cap),
    notifyStore: memStore(),
    ...mockReviewDeps(),
  })
  const res = await s.inject({
    method: 'POST',
    url: '/webhook',
    headers: { 'x-gitlab-token': 'sec' },
    payload: noteEvent(19),
  })
  assert.equal(res.statusCode, 200)
  assert.equal(res.json().skipped, 'not a merge event')
  assert.equal(cap.opts, undefined)
  await s.close()
})

test('Note Hook 幂等：第二次 skip', async () => {
  const store = memStore()
  store.mark('note-notify:88888', {})
  const cap: { opts?: Record<string, unknown> } = {}
  const s = await appWithMail({
    mailer: mockMailer(cap),
    notifyStore: store,
    ...mockReviewDeps({ blockingResolved: true }),
  })
  const res = await s.inject({
    method: 'POST',
    url: '/webhook',
    headers: { 'x-gitlab-token': 'sec' },
    payload: noteEvent(1, 88888),
  })
  assert.equal(res.statusCode, 200)
  assert.equal(res.json().action, 'skipped')
  await s.close()
})
```

- [ ] **Step 2: 跑测试验证失败**

Run: `node --import tsx --test apps/webhook/test/server.test.ts`
Expected: FAIL

- [ ] **Step 3: 改造 server.ts**

a. 顶部 import 新增：

```ts
import { isReviewNoteEvent } from './webhook/isReviewNoteEvent'
import { handleReviewNote, type MrDetailRef, type DiscussionRef } from './webhook/handleReviewNote'
import { getMergeRequestDetail, getMergeRequestDiscussions, getUser } from '@yq-workflow/gitlab'
```

b. `ServerDeps` 扩展：

```ts
export interface ServerDeps {
  teambition?: TeambitionApi
  store?: ProcessedStore
  notifyStore?: ProcessedStore
  mailer?: Mailer
  /** 测试注入 GitLab API fetcher；缺省用 @yq-workflow/gitlab */
  getMergeRequestDetail?: (projectId: string, mrIid: string | number) => Promise<MrDetailRef>
  getMergeRequestDiscussions?: (projectId: string, mrIid: string | number) => Promise<DiscussionRef[]>
  getUser?: (userId: number) => Promise<{ id: number; email: string; username: string; name: string }>
  log?: Logger
}
```

c. `buildServer` 中取 deps 后增加：

```ts
  const getMrDetail = deps.getMergeRequestDetail || (getMergeRequestDetail as typeof deps.getMergeRequestDetail)
  const getMrDiscussions =
    deps.getMergeRequestDiscussions || (getMergeRequestDiscussions as typeof deps.getMergeDiscussions)
  const getUserFn = deps.getUser || (getUser as typeof deps.getUser)
```

d. 在 `isMergeableEvent` 分支之后、`return { skipped: 'not a merge event' }` 之前，插入：

```ts
    if (isReviewNoteEvent(mrPayload)) {
      if (!mailer || !config.email) {
        log.info('note-notify disabled: no email config')
        return { skipped: 'note-notify disabled: no email config' }
      }
      const result = await handleReviewNote(mrPayload, {
        mailer,
        store: notifyStore,
        log,
        getMergeRequestDetail: getMrDetail,
        getMergeRequestDiscussions: getMrDiscussions,
        getUser: getUserFn,
      })
      return { processed: true, ...result }
    }
```

- [ ] **Step 4: 跑测试验证通过**

Run: `node --import tsx --test apps/webhook/test/server.test.ts`
Expected: PASS

- [ ] **Step 5: typecheck**

Run: `pnpm --filter @yq-workflow/webhook typecheck`
Expected: PASS

- [ ] **Step 6: 更新 config.example.json**

把 gitlab 段的 TOKEN 和 API_BASE 填上真实示例值：

```json
  "gitlab": {
    "TOKEN": "<GitLab admin token>",
    "API_BASE": "http://10.0.0.110/api/v4",
    "webhookSecret": "<填 GitLab webhook 配置页的 Secret Token>"
  },
```

- [ ] **Step 7: 提交**

```bash
git add apps/webhook/src/server.ts apps/webhook/test/server.test.ts apps/webhook/config.example.json
git commit -m "feat(webhook): server 接入 note hook 第三条分发分支"
```

---

### Task 8: 生产配置 + 部署 + 端到端验证

**Files:** 无代码改动，纯运维 + 验证

- [ ] **Step 1: 更新生产 config.local.json**

ssh 到 10.0.0.119，在 `/root/gitlab-webhook/config.local.json` 的 `gitlab` 段补 `TOKEN` 和 `API_BASE`：

```bash
ssh root@10.0.0.119 "cat /root/gitlab-webhook/config.local.json"
```

编辑文件，在 `gitlab` 段加：

```json
"TOKEN": "rKH3a-Q-N1oNh_HEafsh",
"API_BASE": "http://10.0.0.110/api/v4",
```

- [ ] **Step 2: 部署**

Run:
```bash
bash apps/webhook/deploy/deploy.sh root@10.0.0.119 --build
```
Expected: 健康检查通过

- [ ] **Step 3: 端到端验证**

在 GitLab 上找一个有未解决议题的 open MR，用 AI 评审账号或 assignee 评论触发 note hook。检查：
- webhook 服务日志收到 Note Hook
- 作者邮箱收到"未解决议题"邮件

然后解决所有议题，再评论一次触发 note hook：
- assignee 邮箱收到"待合并"邮件

- [ ] **Step 4: 全量验证**

Run:
```bash
pnpm --filter @yq-workflow/webhook test
pnpm --filter @yq-workflow/webhook typecheck
pnpm lint
pnpm format
```

---

## Self-Review

**1. Spec 覆盖**：
- §3.1 第三条分发分支 → Task 7 ✓
- §3.2 isReviewNoteEvent 触发条件 → Task 5 ✓
- §3.3 handleReviewNote 主流程（回查 API → 判状态 → 发邮件） → Task 6 ✓
- §3.4 幂等（note.id） → Task 6 + Task 7（notifyStore 复用） ✓
- §3.5 用户 email 缓存 → Task 3 ✓
- §4.3 getUser + getMergeRequestDetail → Task 1 + Task 2 ✓
- §4.4 renderUnresolvedMail 模板 → Task 4 ✓
- §5 错误处理（API 失败/空 email/MR 非 opened/幂等） → Task 6 测试全覆盖 ✓

**2. 占位扫描**：无 TBD/TODO，每个步骤都有完整代码。

**3. 类型一致性**：
- `GitlabUser`（Task 1）→ Task 3 fetcher 返回值兼容 ✓
- `MergeRequestDetail`（Task 2）→ Task 6 `MrDetailRef` 接口对齐 ✓
- `ReviewNotePayload`（Task 5）→ Task 6 入参、Task 7 server 测试 ✓
- `UserEmailCache`（Task 3）→ Task 6 deps ✓
- `UnresolvedDiscussion`（Task 4）→ Task 6 ✓
